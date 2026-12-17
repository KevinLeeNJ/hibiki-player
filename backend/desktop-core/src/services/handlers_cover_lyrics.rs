use super::{parse, ServiceHub, SvcRes};
use crate::events::BackendEvent;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use music_desktop_services::cover_cache::{CoverArtCache, CoverArtCacheOptions};
use music_desktop_services::error::ServiceError;
use music_desktop_services::lyrics::model::{
    InternetProviderLyricSearchResponse, LyricGetQuery, LyricSearchQuery, LyricSource,
    LyricsFetchOptions, LyricsSongMetadata,
};
use music_desktop_services::tag_editor::{
    read_files_metadata_batch, read_local_image, write_files_tags, ArtworkOp, TagValue,
};
use music_local_store::Scope;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;

pub async fn try_handle(
    hub: &Arc<ServiceHub>,
    method: &str,
    params: Option<Value>,
) -> Option<SvcRes> {
    if method == "japaneseLyrics" {
        let res = tokio::task::spawn_blocking(move || crate::furigana::execute(params.as_ref()))
            .await
            .map_err(|e| ("SERVICE_ERROR", e.to_string()))
            .and_then(|inner| inner.map_err(|(c, m)| (c, m.to_string())));
        return Some(res);
    }
    if method.starts_with("coverArt") {
        return Some(handle_cover_art(hub, method, params).await);
    }
    if method.starts_with("lyrics") {
        return Some(handle_lyrics(hub, method, params).await);
    }
    if method.starts_with("tagEditor") {
        return Some(handle_tag_editor(hub, method, params).await);
    }
    None
}

async fn handle_cover_art(hub: &Arc<ServiceHub>, method: &str, params: Option<Value>) -> SvcRes {
    match method {
        "coverArtConfigure" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Cfg {
                cache_dir: PathBuf,
                #[serde(default)]
                ignore_ssl: bool,
            }
            let cfg: Cfg = parse(params)?;
            let cache =
                CoverArtCache::new(CoverArtCacheOptions::new(cfg.cache_dir, cfg.ignore_ssl))
                    .map_err(|e| ("SERVICE_ERROR", e.to_string()))?;
            *hub.cover_cache.lock() = Some(Arc::new(cache));
            Ok(json!({ "method": method }))
        }
        "coverArtGet" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                cache_key: String,
                target_url: String,
            }
            let req: Req = parse(params)?;
            let cache = hub
                .cover_cache
                .lock()
                .clone()
                .ok_or(("NOT_INITIALIZED", "Cover art cache not configured".into()))?;
            match cache.get_cover(&req.cache_key, &req.target_url).await {
                Ok(entry) => Ok(json!({
                    "method": method,
                    "status": 200,
                    "contentType": entry.content_type,
                    "dataBase64": BASE64.encode(entry.bytes),
                })),
                Err(ServiceError::UpstreamStatus { status, message }) => Ok(json!({
                    "method": method,
                    "status": status,
                    "error": message,
                })),
                Err(err) => Ok(json!({
                    "method": method,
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
            Ok(json!({ "method": method }))
        }
        "coverArtClearMemory" => {
            if let Some(cache) = hub.cover_cache.lock().clone() {
                cache.clear_memory();
            }
            Ok(json!({ "method": method }))
        }
        _ => Err(("UNSUPPORTED_METHOD", "Unsupported coverArt method".into())),
    }
}

async fn handle_lyrics(hub: &Arc<ServiceHub>, method: &str, params: Option<Value>) -> SvcRes {
    match method {
        "lyricsGetBySong" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                song: LyricsSongMetadata,
                options: LyricsFetchOptions,
                scope: Scope,
            }
            let req: Req = parse(params)?;
            let data = hub
                .lyrics
                .get_remote_lyrics(&req.song, &req.options, &req.scope)
                .await;
            Ok(json!({ "method": method, "data": data }))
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
            Ok(json!({ "method": method, "data": data }))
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
            Ok(json!({ "method": method, "data": data }))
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
            Ok(json!({ "method": method, "data": data }))
        }
        "lyricsClearCache" => {
            hub.lyrics.clear_cache();
            Ok(json!({ "method": method }))
        }
        _ => Err(("UNSUPPORTED_METHOD", "Unsupported lyrics method".into())),
    }
}

async fn handle_tag_editor(hub: &Arc<ServiceHub>, method: &str, params: Option<Value>) -> SvcRes {
    match method {
        "tagEditorCancel" => {
            hub.tag_cancel.store(true, Ordering::Relaxed);
            Ok(json!({ "method": method }))
        }
        "tagEditorReadLocalImage" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                file_path: PathBuf,
            }
            let req: Req = parse(params)?;
            let res = tokio::task::spawn_blocking(move || read_local_image(&req.file_path))
                .await
                .map_err(|e| ("SERVICE_ERROR", e.to_string()))?;
            let data = match res {
                Ok((data, mime_type)) => {
                    json!({ "success": true, "data": data, "mimeType": mime_type })
                }
                Err(err) => json!({ "success": false, "error": err.to_string() }),
            };
            Ok(json!({ "method": method, "data": data }))
        }
        "tagEditorReadBatch" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                file_paths: Vec<String>,
            }
            let req: Req = parse(params)?;
            hub.tag_cancel.store(false, Ordering::Relaxed);
            let cancel = hub.tag_cancel.clone();
            let ev_tx = hub.event_tx.clone();
            let data = tokio::task::spawn_blocking(move || {
                read_files_metadata_batch(&req.file_paths, &cancel, |processed, total| {
                    ev_tx(BackendEvent::TagEditorProgress { processed, total });
                })
            })
            .await
            .map_err(|e| ("SERVICE_ERROR", e.to_string()))?;
            Ok(json!({ "method": method, "data": data }))
        }
        "tagEditorWriteBatch" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                file_paths: Vec<String>,
                edits: HashMap<String, TagValue>,
                removed: Vec<String>,
                artwork_op: Option<ArtworkOp>,
            }
            let req: Req = parse(params)?;
            let ev_tx = hub.event_tx.clone();
            let data = tokio::task::spawn_blocking(move || {
                write_files_tags(
                    &req.file_paths,
                    &req.edits,
                    &req.removed,
                    req.artwork_op.as_ref(),
                    |processed, total| {
                        ev_tx(BackendEvent::TagEditorProgress { processed, total });
                    },
                )
            })
            .await
            .map_err(|e| ("SERVICE_ERROR", e.to_string()))?;
            Ok(json!({ "method": method, "data": data }))
        }
        _ => Err(("UNSUPPORTED_METHOD", "Unsupported tagEditor method".into())),
    }
}
