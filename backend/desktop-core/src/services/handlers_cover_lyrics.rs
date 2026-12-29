use super::{parse, ServiceHub, SvcRes};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use music_desktop_services::cover_cache::{CoverArtCache, CoverArtCacheOptions};
use music_desktop_services::error::ServiceError;
use music_desktop_services::lyrics::bili_align::{
    BilibiliLyricsRequest, BilibiliLyricsResolution, OffsetAlignmentSource,
};
use music_desktop_services::lyrics::matching_parse::BilibiliMetaSource;
use music_desktop_services::lyrics::model::{
    InternetProviderLyricSearchResponse, LyricGetQuery, LyricSearchQuery, LyricSource,
    LyricsFetchOptions, LyricsSongMetadata,
};
use music_local_store::Scope;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;

pub(super) async fn handle_cover_art(
    hub: &Arc<ServiceHub>,
    method: &str,
    params: Option<Value>,
) -> SvcRes {
    match method {
        "coverArtConfigure" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Cfg {
                cache_dir: PathBuf,
                db_path: Option<PathBuf>,
                #[serde(default)]
                ignore_ssl: bool,
                max_disk_bytes: Option<usize>,
                #[serde(default)]
                proxy_enabled: bool,
                proxy_url: Option<String>,
                #[serde(default)]
                origin_routes: HashMap<String, music_desktop_services::cover_cache::RouteChoice>,
            }
            let cfg: Cfg = parse(params)?;
            let mut opts = CoverArtCacheOptions::new(cfg.cache_dir, cfg.ignore_ssl);
            opts.db_path = cfg.db_path;
            if let Some(max_bytes) = cfg.max_disk_bytes {
                opts.max_disk_bytes = max_bytes;
            }
            let proxy = music_desktop_services::cover_cache::ProxyConfig::normalized(
                cfg.proxy_enabled,
                cfg.proxy_url,
            );
            opts.proxy = proxy.clone();
            opts.origin_routes = cfg.origin_routes;
            let cache = CoverArtCache::new(opts).map_err(|e| ("SERVICE_ERROR", e.to_string()))?;
            if let Some(settings) = hub.settings.lock().clone() {
                cache.set_route_persist_hook(Some(Arc::new(move |routes| {
                    if let Ok(val) = serde_json::to_value(routes) {
                        let _ = settings.set("network_origin_routes", val);
                    }
                })));
            }
            let max_bytes = cache.max_disk_bytes();
            hub.streaming.set_network_config(cfg.ignore_ssl, &proxy);
            hub.streaming.set_cover_cache_max_bytes(max_bytes);
            hub.api_cache_max_bytes.store(
                music_desktop_services::streaming::metadata::metadata_budget_from_cover_bytes(
                    max_bytes,
                ),
                Ordering::Release,
            );
            let cache_arc = Arc::new(cache);
            let purge_target = Arc::clone(&cache_arc);
            hub.local_library
                .set_cover_purge_hook(Arc::new(move |prefixes| {
                    let c = Arc::clone(&purge_target);
                    if let Ok(handle) = tokio::runtime::Handle::try_current() {
                        handle.spawn(async move {
                            let _ = c.delete_by_prefixes(prefixes).await;
                        });
                    }
                }));
            *hub.cover_cache.lock() = Some(cache_arc);
            Ok(json!({}))
        }
        "coverArtGet" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                cache_key: String,
                target_url: String,
                headers: Option<HashMap<String, String>>,
            }
            let req: Req = parse(params)?;
            let cache = hub
                .cover_cache
                .lock()
                .clone()
                .ok_or(("NOT_INITIALIZED", "Cover art cache not configured".into()))?;
            match cache
                .get_cover_with_headers(
                    &req.cache_key,
                    &req.target_url,
                    music_desktop_services::cover_cache::CoverPriority::Normal,
                    req.headers.as_ref(),
                )
                .await
            {
                Ok(entry) => Ok(json!({
                    "status": 200,
                    "contentType": entry.content_type,
                    "dataBase64": BASE64.encode(entry.bytes),
                })),
                Err(ServiceError::UpstreamStatus { status, message }) => Ok(json!({
                    "status": status,
                    "error": message,
                })),
                Err(err) => Ok(json!({
                    "status": 502,
                    "error": err.to_string(),
                })),
            }
        }
        "coverArtClear" => {
            let cache = hub.cover_cache.lock().clone();
            if let Some(cache) = cache {
                let _ = cache.clear().await;
            }
            Ok(json!({}))
        }
        "coverArtClearMemory" => {
            if let Some(cache) = hub.cover_cache.lock().clone() {
                cache.clear_memory();
            }
            Ok(json!({}))
        }
        "coverArtSetMaxSize" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                max_disk_bytes: usize,
            }
            let req: Req = parse(params)?;
            let cache = hub
                .cover_cache
                .lock()
                .clone()
                .ok_or(("NOT_INITIALIZED", "Cover art cache not configured".into()))?;
            let applied = cache.set_max_disk_bytes(req.max_disk_bytes);
            hub.streaming.set_cover_cache_max_bytes(applied);
            let sub_budget =
                music_desktop_services::streaming::metadata::metadata_budget_from_cover_bytes(
                    applied,
                );
            hub.api_cache_max_bytes.store(sub_budget, Ordering::Release);
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |d| d.as_millis() as i64);
            if let Some(db) = hub.store.lock().as_mut() {
                let _ = db.prune_metadata_cache(sub_budget, now);
                let _ = db.prune_server_api_cache(sub_budget, now);
            }
            Ok(json!({
                "maxDiskBytes": applied,
            }))
        }
        "coverArtGetStats" => {
            let cache_opt = hub.cover_cache.lock().clone();
            let (disk_bytes, file_count, max_disk_bytes) = if let Some(cache) = cache_opt {
                let (bytes, count) = cache.disk_stats().await;
                (bytes, count, cache.max_disk_bytes())
            } else {
                (
                    0,
                    0,
                    music_desktop_services::cover_cache::DEFAULT_MAX_DISK_BYTES,
                )
            };
            let (metadata_bytes, metadata_entries) = hub.streaming.metadata_cache_stats();
            let (server_cache_bytes, server_cache_entries, lyrics_cache_entries, waveform_entries) = {
                let guard = hub.store.lock();
                if let Some(db) = guard.as_ref() {
                    let (sb, se) = db.server_api_cache_stats().unwrap_or((0, 0));
                    let (le, we) = db.cache_table_counts().unwrap_or((0, 0));
                    (sb, se, le, we)
                } else {
                    (0, 0, 0, 0)
                }
            };
            Ok(json!({
                "diskBytes": disk_bytes,
                "fileCount": file_count,
                "maxDiskBytes": max_disk_bytes,
                "metadataBytes": metadata_bytes,
                "metadataEntries": metadata_entries,
                "serverCacheBytes": server_cache_bytes,
                "serverCacheEntries": server_cache_entries,
                "lyricsCacheEntries": lyrics_cache_entries,
                "waveformEntries": waveform_entries,
            }))
        }
        _ => Err(("UNSUPPORTED_METHOD", "Unsupported coverArt method".into())),
    }
}

pub(super) async fn handle_lyrics(
    hub: &Arc<ServiceHub>,
    method: &str,
    params: Option<Value>,
) -> SvcRes {
    match method {
        "japaneseLyrics" => {
            tokio::task::spawn_blocking(move || crate::furigana::execute(params.as_ref()))
                .await
                .map_err(|e| ("SERVICE_ERROR", e.to_string()))?
                .map_err(|(c, m)| (c, m.to_string()))
        }
        "lyricsGetBySong" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                song: LyricsSongMetadata,
                options: LyricsFetchOptions,
                scope: Scope,
                #[serde(default)]
                remote_source: Option<String>,
            }
            let req: Req = parse(params)?;
            let bili_id = parse_bili_route(&req.scope, req.remote_source.as_deref());
            if let Some((bvid, cid)) = bili_id {
                let auth_cookie = hub.streaming.bilibili_auth_cookie();
                let bili_req = BilibiliLyricsRequest {
                    bvid: &bvid,
                    cid,
                    auth_cookie: auth_cookie.as_deref(),
                    intro_ms: None,
                    manual_offset_ms: None,
                };
                let res = hub
                    .lyrics
                    .get_bilibili_lyrics(&bili_req, &req.options, &req.scope)
                    .await
                    .map_err(|e| ("SERVICE_ERROR", e))?;
                return Ok(json!({ "data": res.result }));
            }
            let data = hub
                .lyrics
                .get_remote_lyrics(&req.song, &req.options, &req.scope)
                .await;
            Ok(json!({ "data": data }))
        }
        "lyricsGetBilibili" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                bvid: String,
                #[serde(default)]
                cid: Option<u64>,
                #[serde(default)]
                intro_ms: Option<i64>,
                #[serde(default)]
                manual_offset_ms: Option<i64>,
                #[serde(default)]
                server_id: Option<String>,
                #[serde(default)]
                account_id: Option<String>,
                #[serde(default)]
                song_id: Option<String>,
                #[serde(default)]
                options: Option<LyricsFetchOptions>,
            }
            let req: Req = parse(params)?;
            let scope = Scope {
                server_id: req.server_id.unwrap_or_else(|| "bili".into()),
                account_id: req.account_id.unwrap_or_else(|| "default".into()),
                song_id: req.song_id.unwrap_or_else(|| match req.cid {
                    Some(cid) => format!("bili:{}:{cid}", req.bvid),
                    None => format!("bili:{}", req.bvid),
                }),
                media_version: "1".into(),
            };
            let options = req.options.unwrap_or_else(|| LyricsFetchOptions {
                fetch_romanization: false,
                fetch_translation: false,
                ignore_title_translation: true,
                sources: LyricSource::ALL.to_vec(),
            });
            let auth_cookie = hub.streaming.bilibili_auth_cookie();
            let bili_req = BilibiliLyricsRequest {
                bvid: &req.bvid,
                cid: req.cid,
                auth_cookie: auth_cookie.as_deref(),
                intro_ms: req.intro_ms,
                manual_offset_ms: req.manual_offset_ms,
            };
            let resolution = hub
                .lyrics
                .get_bilibili_lyrics(&bili_req, &options, &scope)
                .await
                .map_err(|e| ("SERVICE_ERROR", e))?;
            Ok(json!({ "data": serialize_bilibili_resolution(&resolution) }))
        }
        "lyricsCascadeWordLevel" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                fallbacks: Vec<InternetProviderLyricSearchResponse>,
                options: LyricsFetchOptions,
                scope: Scope,
                song: LyricsSongMetadata,
            }
            let req: Req = parse(params)?;
            let data = hub
                .lyrics
                .cascade_word_level_lyrics(&req.fallbacks, &req.options, &req.scope, &req.song)
                .await;
            Ok(json!({ "data": data }))
        }
        "lyricsSearch" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                params: LyricSearchQuery,
                sources: Vec<LyricSource>,
            }
            let req: Req = parse(params)?;
            let data = hub
                .lyrics
                .search_remote_lyrics(&req.params, &req.sources)
                .await;
            Ok(json!({ "data": data }))
        }
        "lyricsGetByRemoteId" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                query: LyricGetQuery,
                options: LyricsFetchOptions,
            }
            let req: Req = parse(params)?;
            let data = hub
                .lyrics
                .get_remote_lyrics_by_id(&req.query, &req.options)
                .await;
            Ok(json!({ "data": data }))
        }
        "lyricsClearCache" => {
            hub.lyrics.clear_cache();
            Ok(json!({}))
        }
        _ => Err(("UNSUPPORTED_METHOD", "Unsupported lyrics method".into())),
    }
}

pub(super) fn parse_bili_route(
    scope: &Scope,
    remote_source: Option<&str>,
) -> Option<(String, Option<u64>)> {
    let raw = scope.song_id.trim();
    let is_bili_source = remote_source.is_some_and(|s| {
        let lower = s.trim().to_ascii_lowercase();
        lower == "bili" || lower == "bilibili"
    });
    let stripped = raw
        .strip_prefix("bili:")
        .or_else(|| raw.strip_prefix("bilibili:"));
    let candidate = if let Some(rest) = stripped {
        rest
    } else if is_bili_source || scope.server_id.eq_ignore_ascii_case("bili") {
        raw
    } else {
        return None;
    };
    let (bvid, cid) = match candidate.split_once(':') {
        Some((b, c)) => (b.trim(), c.trim().parse::<u64>().ok()),
        None => (candidate.trim(), None),
    };
    let valid_bvid = bvid.len() >= 4
        && (bvid.starts_with("BV") || bvid.starts_with("bv"))
        && bvid.chars().all(|c| c.is_ascii_alphanumeric());
    valid_bvid.then(|| (bvid.to_string(), cid))
}

fn serialize_bilibili_resolution(res: &BilibiliLyricsResolution) -> Value {
    let align_src = match res.alignment.source {
        OffsetAlignmentSource::Manual => "manual",
        OffsetAlignmentSource::AnchorMedian => "anchor_median",
        OffsetAlignmentSource::IntroFallback => "intro_fallback",
        OffsetAlignmentSource::None => "none",
    };
    let meta_src = match res.extracted.source_field {
        BilibiliMetaSource::BgmInfo => "bgm_info",
        BilibiliMetaSource::PartTitle => "part_title",
        BilibiliMetaSource::Description => "description",
        BilibiliMetaSource::VideoTitle => "video_title",
    };
    json!({
        "autoOffsetMs": res.auto_offset_ms,
        "alignment": {
            "offsetMs": res.alignment.offset_ms,
            "source": align_src,
            "matchedAnchors": res.alignment.matched_anchors,
            "dispersionMs": res.alignment.dispersion_ms,
        },
        "extracted": {
            "title": res.extracted.title,
            "artist": res.extracted.artist,
            "upAuthorHint": res.extracted.up_author_hint,
            "sourceField": meta_src,
        },
        "result": res.result,
    })
}

#[cfg(test)]
mod tests {
    use super::parse_bili_route;
    use music_local_store::Scope;

    fn scope(server_id: &str, song_id: &str) -> Scope {
        Scope {
            server_id: server_id.into(),
            account_id: "default".into(),
            song_id: song_id.into(),
            media_version: "1".into(),
        }
    }

    #[test]
    fn detects_bilibili_bvid_and_optional_cid_from_scope_or_source() {
        assert_eq!(
            parse_bili_route(&scope("srv", "bili:BV1xx411c7mD"), None),
            Some(("BV1xx411c7mD".into(), None))
        );
        assert_eq!(
            parse_bili_route(&scope("srv", "bili:BV1xx411c7mD:12345"), None),
            Some(("BV1xx411c7mD".into(), Some(12345)))
        );
        assert_eq!(
            parse_bili_route(&scope("bili", "BV1xx411c7mD:99"), None),
            Some(("BV1xx411c7mD".into(), Some(99)))
        );
        assert_eq!(
            parse_bili_route(&scope("srv", "BV1xx411c7mD"), Some("bili")),
            Some(("BV1xx411c7mD".into(), None))
        );
        assert_eq!(parse_bili_route(&scope("srv", "song-123"), None), None);
    }
}
