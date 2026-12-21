use super::{parse, ServiceHub, SvcRes};
use music_desktop_services::streaming::cleanup::build_cleanup_prefixes;
use music_local_store::{EntityMetadataRef, ServerApiCacheEntry, ServerLyricsCacheEntry};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

const DEFAULT_API_CACHE_MAX_BYTES: i64 = 512 * 1024 * 1024 / 10;

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

pub(super) fn try_handle(
    hub: &Arc<ServiceHub>,
    method: &str,
    params: Option<Value>,
) -> Option<SvcRes> {
    let res = match method {
        "serverCacheSyncWatermark" => handle_sync_watermark(hub, params),
        "serverCacheGet" => handle_get(hub, params),
        "serverCachePut" => handle_put(hub, params),
        "serverCacheInvalidate" => handle_invalidate(hub, params),
        "serverCacheClear" => handle_clear(hub, params),
        "serverCachePurgeServer" => handle_purge_server(hub, params),
        "serverCacheReconcileEntities" => handle_reconcile_entities(hub, params),
        "serverLyricsCacheGet" => handle_get_server_lyrics(hub, params),
        "serverLyricsCachePut" => handle_put_server_lyrics(hub, params),
        "waveformClear" => handle_waveform_clear(hub),
        _ => return None,
    };
    Some(res)
}

fn handle_sync_watermark(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Req {
        server_id: String,
        watermark: String,
    }
    let req: Req = parse(params)?;
    let mut guard = hub.store.lock();
    let db = guard
        .as_mut()
        .ok_or(("STORE_CLOSED", "Local store is not open".into()))?;
    let data = db
        .sync_server_watermark(&req.server_id, &req.watermark, now_ms())
        .map_err(|e| ("STORE_ERROR", e.to_string()))?;
    Ok(json!({ "method": "serverCacheSyncWatermark", "data": data }))
}

fn handle_get(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Req {
        server_id: String,
        cache_key: String,
        #[serde(default)]
        allow_stale: bool,
    }
    let req: Req = parse(params)?;
    let guard = hub.store.lock();
    let db = guard
        .as_ref()
        .ok_or(("STORE_CLOSED", "Local store is not open".into()))?;
    let found = db
        .get_server_api_cache(&req.server_id, &req.cache_key, now_ms(), req.allow_stale)
        .map_err(|e| ("STORE_ERROR", e.to_string()))?;
    let data = found.map(|(entry, is_stale)| {
        json!({
            "payloadJson": entry.payload_json,
            "category": entry.category,
            "entityId": entry.entity_id,
            "generation": entry.generation,
            "fetchedAt": entry.fetched_at,
            "expiresAt": entry.expires_at,
            "isStale": is_stale,
        })
    });
    Ok(json!({ "method": "serverCacheGet", "data": data }))
}

fn handle_put(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Req {
        server_id: String,
        cache_key: String,
        category: String,
        entity_id: Option<String>,
        payload_json: String,
        ttl_ms: i64,
    }
    let req: Req = parse(params)?;
    let now = now_ms();
    let byte_size = (req.cache_key.len() + req.payload_json.len()) as i64;
    let entry = ServerApiCacheEntry {
        server_id: req.server_id,
        cache_key: req.cache_key,
        category: req.category,
        entity_id: req.entity_id,
        generation: 1,
        payload_json: req.payload_json,
        byte_size,
        fetched_at: now,
        accessed_at: now,
        expires_at: now.saturating_add(req.ttl_ms.max(0)),
    };
    let budget = hub.api_cache_max_bytes.load(Ordering::Acquire);
    let max_bytes = if budget > 0 {
        budget
    } else {
        DEFAULT_API_CACHE_MAX_BYTES
    };
    let mut guard = hub.store.lock();
    let db = guard
        .as_mut()
        .ok_or(("STORE_CLOSED", "Local store is not open".into()))?;
    db.put_server_api_cache(&entry, max_bytes, now)
        .map_err(|e| ("STORE_ERROR", e.to_string()))?;
    Ok(json!({ "method": "serverCachePut" }))
}

fn handle_invalidate(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Req {
        server_id: String,
        #[serde(default)]
        categories: Vec<String>,
        entity_id: Option<String>,
    }
    let req: Req = parse(params)?;
    let mut guard = hub.store.lock();
    let db = guard
        .as_mut()
        .ok_or(("STORE_CLOSED", "Local store is not open".into()))?;
    let removed = db
        .invalidate_server_api_cache(&req.server_id, &req.categories, req.entity_id.as_deref())
        .map_err(|e| ("STORE_ERROR", e.to_string()))?;
    Ok(json!({
        "method": "serverCacheInvalidate",
        "data": { "removed": removed },
    }))
}

fn handle_clear(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    #[derive(Deserialize, Default)]
    #[serde(rename_all = "camelCase")]
    struct Req {
        server_id: Option<String>,
    }
    let req: Req = params
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default();
    let mut guard = hub.store.lock();
    let db = guard
        .as_mut()
        .ok_or(("STORE_CLOSED", "Local store is not open".into()))?;
    db.clear_server_api_cache(req.server_id.as_deref())
        .map_err(|e| ("STORE_ERROR", e.to_string()))?;
    Ok(json!({ "method": "serverCacheClear" }))
}

fn handle_get_server_lyrics(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Req {
        server_id: String,
        account_id: String,
        song_id: String,
        media_revision: String,
    }
    let req: Req = parse(params)?;
    let guard = hub.store.lock();
    let db = guard
        .as_ref()
        .ok_or(("STORE_CLOSED", "Local store is not open".into()))?;
    let found = db
        .get_server_lyrics_cache(
            &req.server_id,
            &req.account_id,
            &req.song_id,
            &req.media_revision,
            now_ms(),
        )
        .map_err(|e| ("STORE_ERROR", e.to_string()))?;
    let data = found.map(|entry| {
        json!({
            "hasLyrics": entry.has_lyrics,
            "payloadJson": entry.payload_json,
            "fetchedAt": entry.fetched_at,
            "expiresAt": entry.expires_at,
        })
    });
    Ok(json!({ "method": "serverLyricsCacheGet", "data": data }))
}

fn handle_put_server_lyrics(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Req {
        server_id: String,
        account_id: String,
        song_id: String,
        media_revision: String,
        has_lyrics: bool,
        payload_json: String,
        ttl_ms: i64,
    }
    let req: Req = parse(params)?;
    let now = now_ms();
    let entry = ServerLyricsCacheEntry {
        server_id: req.server_id,
        account_id: req.account_id,
        song_id: req.song_id,
        media_revision: req.media_revision,
        has_lyrics: req.has_lyrics,
        payload_json: req.payload_json,
        fetched_at: now,
        accessed_at: now,
        expires_at: now.saturating_add(req.ttl_ms.max(0)),
    };
    let mut guard = hub.store.lock();
    let db = guard
        .as_mut()
        .ok_or(("STORE_CLOSED", "Local store is not open".into()))?;
    db.put_server_lyrics_cache(&entry, now)
        .map_err(|e| ("STORE_ERROR", e.to_string()))?;
    Ok(json!({ "method": "serverLyricsCachePut" }))
}

fn handle_waveform_clear(hub: &Arc<ServiceHub>) -> SvcRes {
    let guard = hub.store.lock();
    if let Some(db) = guard.as_ref() {
        db.clear_waveform_peaks()
            .map_err(|e| ("STORE_ERROR", e.to_string()))?;
    }
    Ok(json!({ "method": "waveformClear" }))
}

fn handle_purge_server(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Req {
        server_id: String,
        #[serde(default)]
        is_local: bool,
    }
    let req: Req = parse(params)?;
    let server_id = req.server_id.trim().to_string();
    if server_id.is_empty() {
        return Err(("INVALID_REQUEST", "serverId is required".into()));
    }
    let hub_clone = Arc::clone(hub);
    tokio::spawn(async move {
        let is_local = req.is_local;
        let sid = server_id.clone();
        let hub_db = Arc::clone(&hub_clone);
        let cover_prefixes = tokio::task::spawn_blocking(move || {
            if is_local {
                let _ = hub_db.local_library.delete(&sid);
            }
            let mut guard = hub_db.store.lock();
            let Some(db) = guard.as_mut() else {
                return Vec::new();
            };
            let orphans = db.purge_server_store_data(&sid).unwrap_or_default();
            let (meta_prefixes, cover_prefixes) = build_cleanup_prefixes(&orphans, Some(&sid));
            let _ = db.delete_metadata_cache_by_prefixes(&meta_prefixes);
            cover_prefixes
        })
        .await
        .unwrap_or_default();

        if !cover_prefixes.is_empty() {
            let cache_opt = hub_clone.cover_cache.lock().clone();
            if let Some(cache) = cache_opt {
                let _ = cache.delete_by_prefixes(cover_prefixes).await;
            }
        }
    });
    Ok(json!({ "method": "serverCachePurgeServer", "accepted": true }))
}

fn handle_reconcile_entities(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct EntityRefParam {
        entity_type: String,
        entity_id: String,
        name: String,
        #[serde(default)]
        artist: String,
        #[serde(default)]
        album: String,
        #[serde(default)]
        image_id: String,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Req {
        server_id: String,
        #[serde(default)]
        refs: Vec<EntityRefParam>,
    }
    let req: Req = parse(params)?;
    let server_id = req.server_id.trim().to_string();
    if server_id.is_empty() {
        return Err(("INVALID_REQUEST", "serverId is required".into()));
    }
    if req.refs.is_empty() {
        return Ok(json!({ "method": "serverCacheReconcileEntities", "accepted": true }));
    }
    let refs: Vec<EntityMetadataRef> = req
        .refs
        .into_iter()
        .map(|r| EntityMetadataRef {
            server_id: server_id.clone(),
            entity_type: r.entity_type,
            entity_id: r.entity_id,
            name: r.name,
            artist: r.artist,
            album: r.album,
            image_id: r.image_id,
        })
        .collect();
    let hub_clone = Arc::clone(hub);
    tokio::spawn(async move {
        let hub_db = Arc::clone(&hub_clone);
        let cover_prefixes = tokio::task::spawn_blocking(move || {
            let mut guard = hub_db.store.lock();
            let Some(db) = guard.as_mut() else {
                return Vec::new();
            };
            let orphans = db
                .reconcile_entity_refs(&refs, now_ms())
                .unwrap_or_default();
            if orphans.is_empty() {
                return Vec::new();
            }
            let (meta_prefixes, cover_prefixes) = build_cleanup_prefixes(&orphans, None);
            let _ = db.delete_metadata_cache_by_prefixes(&meta_prefixes);
            cover_prefixes
        })
        .await
        .unwrap_or_default();

        if !cover_prefixes.is_empty() {
            let cache_opt = hub_clone.cover_cache.lock().clone();
            if let Some(cache) = cache_opt {
                let _ = cache.delete_by_prefixes(cover_prefixes).await;
            }
        }
    });
    Ok(json!({ "method": "serverCacheReconcileEntities", "accepted": true }))
}
