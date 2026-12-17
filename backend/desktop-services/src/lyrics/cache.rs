use crate::lyrics::model::{
    InternetProviderLyricSearchResponse, LyricsFetchOptions, ProviderLyricsResult,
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
        Some(LyricsCacheRecord {
            cascade_failures: record.cascade_failures,
            content_hash,
            expires_at: record.expires_at,
            fallbacks,
            fetched_at: record.fetched_at,
            overlays,
            result,
        })
    }

    pub fn write(
        &self,
        scope: &Scope,
        result: &ProviderLyricsResult,
        fallbacks: &[InternetProviderLyricSearchResponse],
        options: &LyricsFetchOptions,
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
        });
        self.put(scope, payload, POSITIVE_TTL_MS);
    }

    pub fn write_negative(&self, scope: &Scope) {
        let payload = json!({
            "contentHash": "",
            "parserVersion": PARSER_VERSION,
            "result": Value::Null,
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
