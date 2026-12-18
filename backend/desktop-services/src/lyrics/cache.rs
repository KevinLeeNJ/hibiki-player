use crate::lyrics::model::{
    InternetProviderLyricSearchResponse, LyricSource, LyricsFetchOptions, ProviderLyricsResult,
};
use md5::{Digest, Md5};
use music_local_store::{LyricsCacheEntry as StoreCacheEntry, Scope, Store};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

const POSITIVE_TTL_MS: i64 = 7 * 24 * 60 * 60 * 1000;
const NEGATIVE_TTL_MS: i64 = 5 * 60 * 1000;
const PARSER_VERSION: u64 = 1;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct CachedOverlays {
    pub romanization: bool,
    pub translation: bool,
}

#[derive(Clone, Debug)]
pub struct LyricsCacheRecord {
    pub cascade_failures: u32,
    pub content_hash: String,
    pub expires_at: i64,
    pub fallbacks: Vec<InternetProviderLyricSearchResponse>,
    pub fetched_at: i64,
    pub overlays: CachedOverlays,
    pub result: Option<ProviderLyricsResult>,
    pub sources: Vec<LyricSource>,
}

pub fn unsearched_sources(cached: &[LyricSource], requested: &[LyricSource]) -> Vec<LyricSource> {
    let mut missing = Vec::new();
    for &src in requested {
        if !cached.contains(&src) && !missing.contains(&src) {
            missing.push(src);
        }
    }
    missing
}

pub fn merge_sources(existing: &[LyricSource], added: &[LyricSource]) -> Vec<LyricSource> {
    let mut merged = existing.to_vec();
    for &src in added {
        if !merged.contains(&src) {
            merged.push(src);
        }
    }
    merged
}

#[derive(Clone)]
pub struct LyricsCache {
    store: Arc<Mutex<Option<Store>>>,
}

impl LyricsCache {
    pub fn new(store: Arc<Mutex<Option<Store>>>) -> Self {
        Self { store }
    }

    pub fn read(&self, scope: &Scope) -> Option<LyricsCacheRecord> {
        let guard = self.store.lock();
        let store = guard.as_ref()?;
        let record = store.lyrics_cache(scope, now_ms()).ok().flatten()?;
        if record.payload.get("parserVersion").and_then(Value::as_u64) != Some(PARSER_VERSION) {
            return None;
        }
        let content_hash = record
            .payload
            .get("contentHash")
            .and_then(Value::as_str)?
            .to_string();
        let result_val = record.payload.get("result")?;
        let result = if result_val.is_null() {
            None
        } else {
            Some(serde_json::from_value::<ProviderLyricsResult>(result_val.clone()).ok()?)
        };
        let fallbacks = record
            .payload
            .get("fallbacks")
            .and_then(|v| serde_json::from_value(v.clone()).ok())
            .unwrap_or_default();
        let overlays = record
            .payload
            .get("overlays")
            .and_then(|v| serde_json::from_value(v.clone()).ok())
            .unwrap_or_default();
        let sources = record
            .payload
            .get("sources")
            .and_then(|v| serde_json::from_value(v.clone()).ok())
            .unwrap_or_default();
        Some(LyricsCacheRecord {
            cascade_failures: record.cascade_failures,
            content_hash,
            expires_at: record.expires_at,
            fallbacks,
            fetched_at: record.fetched_at,
            overlays,
            result,
            sources,
        })
    }

    pub fn write(
        &self,
        scope: &Scope,
        result: &ProviderLyricsResult,
        fallbacks: &[InternetProviderLyricSearchResponse],
        options: &LyricsFetchOptions,
    ) {
        self.write_with_sources(scope, result, fallbacks, options, &options.sources);
    }

    pub fn write_with_sources(
        &self,
        scope: &Scope,
        result: &ProviderLyricsResult,
        fallbacks: &[InternetProviderLyricSearchResponse],
        options: &LyricsFetchOptions,
        sources: &[LyricSource],
    ) {
        let content_hash = content_hash_of(result);
        let payload = json!({
            "contentHash": content_hash,
            "fallbacks": fallbacks,
            "overlays": {
                "romanization": options.fetch_romanization,
                "translation": options.fetch_translation,
            },
            "parserVersion": PARSER_VERSION,
            "result": result,
            "sources": sources,
        });
        self.put(scope, payload, POSITIVE_TTL_MS);
    }

    pub fn write_negative(&self, scope: &Scope, sources: &[LyricSource]) {
        let payload = json!({
            "contentHash": "",
            "parserVersion": PARSER_VERSION,
            "result": Value::Null,
            "sources": sources,
        });
        self.put(scope, payload, NEGATIVE_TTL_MS);
    }

    pub fn record_cascade_failure(&self, scope: &Scope) {
        let guard = self.store.lock();
        if let Some(store) = guard.as_ref() {
            let _ = store.record_cascade_failure(scope);
        }
    }

    pub fn clear_all(&self) {
        let guard = self.store.lock();
        if let Some(store) = guard.as_ref() {
            let _ = store.clear_lyrics_cache();
        }
    }

    fn put(&self, scope: &Scope, payload: Value, ttl_ms: i64) {
        let fetched_at = now_ms();
        let entry = StoreCacheEntry {
            cascade_failures: 0,
            expires_at: fetched_at + ttl_ms,
            fetched_at,
            payload,
        };
        let mut guard = self.store.lock();
        if let Some(store) = guard.as_mut() {
            let _ = store.put_lyrics_cache(scope, &entry);
        }
    }
}

fn content_hash_of(result: &ProviderLyricsResult) -> String {
    let serialized = serde_json::to_string(&result.lyrics.lyrics).unwrap_or_default();
    let digest = Md5::digest(serialized.as_bytes());
    hex::encode(digest)
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lyrics::model::{FullLyricsMetadata, LyricsResponse};

    #[test]
    fn unsearched_sources_detects_newly_enabled_providers() {
        let cached = vec![LyricSource::LrcLib, LyricSource::SimpMusic];
        let requested = vec![
            LyricSource::LrcLib,
            LyricSource::QqMusic,
            LyricSource::NetEase,
            LyricSource::QqMusic,
        ];
        assert_eq!(
            unsearched_sources(&cached, &requested),
            vec![LyricSource::QqMusic, LyricSource::NetEase]
        );
        assert_eq!(
            merge_sources(&cached, &[LyricSource::QqMusic, LyricSource::NetEase]),
            vec![
                LyricSource::LrcLib,
                LyricSource::SimpMusic,
                LyricSource::QqMusic,
                LyricSource::NetEase,
            ]
        );
    }

    #[test]
    fn cache_persists_searched_sources_round_trip() {
        let dir = tempfile::tempdir().expect("tempdir");
        let store = Store::open(&dir.path().join("lyrics.sqlite")).expect("sqlite store");
        let cache = LyricsCache::new(Arc::new(Mutex::new(Some(store))));
        let scope = Scope {
            server_id: "srv-1".into(),
            account_id: "acct-1".into(),
            song_id: "song-1".into(),
            media_version: "1".into(),
        };
        let options = LyricsFetchOptions {
            fetch_romanization: false,
            fetch_translation: false,
            ignore_title_translation: false,
            sources: vec![LyricSource::LrcLib, LyricSource::SimpMusic],
        };
        let result = ProviderLyricsResult {
            lyrics: FullLyricsMetadata {
                artist: "Artist".into(),
                lyrics: LyricsResponse::Unsynced("line".into()),
                match_confidence: Some(0.9),
                name: "Song".into(),
                offset_ms: None,
                remote: true,
                remote_id: Some("id-1".into()),
                source: LyricSource::LrcLib,
                source_format: None,
                timing_granularity: Some("line".into()),
            },
            romanization: None,
            translation: None,
        };

        cache.write(&scope, &result, &[], &options);
        let record = cache.read(&scope).expect("cached record");
        assert_eq!(
            record.sources,
            vec![LyricSource::LrcLib, LyricSource::SimpMusic]
        );
    }
}
