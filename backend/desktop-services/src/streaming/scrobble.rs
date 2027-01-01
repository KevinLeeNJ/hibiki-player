use super::auth::StreamingAuthManager;
use super::metadata::build_cache_key;
use super::model::{
    EnrichedMetadata, MetadataEnrichRequest, SongAnchorHint, StreamingPlatform,
    StreamingScrobbleRequest, StreamingScrobbleResult,
};
use super::providers::{
    bilibili_account, kugou, kugou_account, netease, netease_account, qq, qq_account,
};
use super::song_match::pick_best_song_candidate;
use futures_util::future::join_all;
use music_local_store::{MetadataCacheEntry, Store};
use parking_lot::Mutex;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

const HIT_TTL_MS: i64 = 30 * 24 * 60 * 60 * 1000;
const MISS_TTL_MS: i64 = 24 * 60 * 60 * 1000;

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

pub async fn scrobble_track(
    client: &reqwest::Client,
    store: &Arc<Mutex<Option<Store>>>,
    auth: &StreamingAuthManager,
    req: StreamingScrobbleRequest,
) -> Vec<StreamingScrobbleResult> {
    if req.source_platform == Some(StreamingPlatform::Bili) {
        return scrobble_bili(client, auth, &req).await;
    }
    if let (Some(platform), Some(source_id)) = (
        req.source_platform.filter(|p| p.supports_account()),
        req.source_id.as_deref().filter(|s| !s.trim().is_empty()),
    ) {
        let Some(cookie) = auth.cookie_header(platform) else {
            return Vec::new();
        };
        return vec![
            report_direct(client, platform, &cookie, source_id, None, req.played_secs).await,
        ];
    }

    let targets = auth.logged_in_platforms(&StreamingPlatform::MUSIC_ACCOUNT_PLATFORMS);
    if targets.is_empty() || req.title.trim().is_empty() {
        return Vec::new();
    }
    let hint = SongAnchorHint {
        title: req.title.clone(),
        artist: req.artist.clone(),
        album: req.album.clone(),
        duration_ms: req.duration_ms,
    };
    let futs = targets.into_iter().map(|platform| {
        let c = client.clone();
        let st = Arc::clone(store);
        let h = hint.clone();
        let cookie = auth.cookie_header(platform).unwrap_or_default();
        let secs = req.played_secs;
        async move {
            let matched = resolve_platform_song_id(&c, &st, platform, &h).await;
            let Some((id, numeric_id)) = matched else {
                return StreamingScrobbleResult {
                    platform,
                    ok: true,
                    unmatched: true,
                    matched_id: None,
                    error: None,
                };
            };
            report_direct(&c, platform, &cookie, &id, numeric_id.as_deref(), secs).await
        }
    });
    join_all(futs).await
}

async fn scrobble_bili(
    client: &reqwest::Client,
    auth: &StreamingAuthManager,
    req: &StreamingScrobbleRequest,
) -> Vec<StreamingScrobbleResult> {
    let Some(cookie) = auth.cookie_header(StreamingPlatform::Bili) else {
        return Vec::new();
    };
    let Some(bvid) = req
        .bvid
        .as_deref()
        .or(req.source_id.as_deref())
        .filter(|s| !s.trim().is_empty())
    else {
        return Vec::new();
    };
    let res =
        bilibili_account::report_heartbeat(client, &cookie, bvid, req.cid, req.played_secs).await;
    vec![match res {
        Ok(()) => StreamingScrobbleResult {
            platform: StreamingPlatform::Bili,
            ok: true,
            unmatched: false,
            matched_id: Some(bvid.to_string()),
            error: None,
        },
        Err(error) => StreamingScrobbleResult {
            platform: StreamingPlatform::Bili,
            ok: false,
            unmatched: false,
            matched_id: Some(bvid.to_string()),
            error: Some(error),
        },
    }]
}

async fn resolve_platform_song_id(
    client: &reqwest::Client,
    store: &Arc<Mutex<Option<Store>>>,
    platform: StreamingPlatform,
    hint: &SongAnchorHint,
) -> Option<(String, Option<String>)> {
    let cache_req = MetadataEnrichRequest {
        entity_type: "song".into(),
        name: hint.title.clone(),
        artist: hint.artist.clone(),
        album: hint.album.clone(),
        duration_ms: hint.duration_ms,
        enabled_platforms: vec![platform.code().into()],
        ..Default::default()
    };
    let key = build_cache_key(&cache_req);
    let now = now_ms();
    if let Some(cached) = store
        .lock()
        .as_ref()
        .and_then(|db| db.get_metadata_cache(&key, now).ok().flatten())
    {
        if cached.status == "miss" {
            return None;
        }
        if let Ok(meta) = serde_json::from_str::<EnrichedMetadata>(&cached.payload_json) {
            if let Some(id) = meta
                .platform_ids
                .get(platform.code())
                .filter(|s| !s.is_empty())
            {
                let numeric = meta
                    .platform_ids
                    .get(&format!("{}_num", platform.code()))
                    .cloned();
                return Some((id.clone(), numeric));
            }
        }
    }

    let query = match hint.artist.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(a) => format!("{} {a}", hint.title.trim()),
        None => hint.title.trim().to_string(),
    };
    let tracks = match platform {
        StreamingPlatform::Wy => netease::search_songs(client, &query, 1, 8).await.ok()?.0,
        StreamingPlatform::Tx => qq::search_songs(client, &query, 1, 8).await.ok()?.0,
        StreamingPlatform::Kg => kugou::search_songs(client, &query, 1, 8).await.ok()?.0,
        _ => return None,
    };
    let picked = pick_best_song_candidate(hint, &tracks);
    let mut meta = EnrichedMetadata::default();
    let result = picked.map(|t| {
        let numeric = match platform {
            StreamingPlatform::Tx => t.extra.get("songId"),
            StreamingPlatform::Kg => t.extra.get("albumAudioId"),
            _ => None,
        }
        .and_then(|v| {
            v.as_i64()
                .map(|n| n.to_string())
                .or_else(|| v.as_str().map(String::from))
        });
        meta.platform_ids
            .insert(platform.code().into(), t.id.clone());
        if let Some(ref num) = numeric {
            meta.platform_ids
                .insert(format!("{}_num", platform.code()), num.clone());
        }
        meta.source_platform = Some(platform.code().into());
        (t.id.clone(), numeric)
    });
    let payload_json = serde_json::to_string(&meta).unwrap_or_else(|_| "{}".into());
    let (status, ttl) = if result.is_some() {
        ("hit", HIT_TTL_MS)
    } else {
        ("miss", MISS_TTL_MS)
    };
    let entry = MetadataCacheEntry {
        cache_key: key,
        entity_type: "song".into(),
        source_platform: meta.source_platform,
        payload_json,
        status: status.into(),
        byte_size: 0,
        fetched_at: now,
        accessed_at: now,
        expires_at: now + ttl,
    };
    if let Some(db) = store.lock().as_mut() {
        let _ = db.put_metadata_cache(&entry);
    }
    result
}

async fn report_direct(
    client: &reqwest::Client,
    platform: StreamingPlatform,
    cookie: &str,
    id: &str,
    numeric_id: Option<&str>,
    played_secs: u64,
) -> StreamingScrobbleResult {
    let outcome = match platform {
        StreamingPlatform::Wy => {
            netease_account::report_play(client, cookie, id, played_secs).await
        }
        StreamingPlatform::Tx => {
            qq_account::report_play(client, cookie, id, numeric_id, played_secs).await
        }
        StreamingPlatform::Kg => {
            kugou_account::report_play(client, cookie, id, numeric_id, played_secs).await
        }
        _ => Err(format!("Scrobble unsupported for {}", platform.code())),
    };
    match outcome {
        Ok(()) => StreamingScrobbleResult {
            platform,
            ok: true,
            unmatched: false,
            matched_id: Some(id.to_string()),
            error: None,
        },
        Err(error) => StreamingScrobbleResult {
            platform,
            ok: false,
            unmatched: false,
            matched_id: Some(id.to_string()),
            error: Some(error),
        },
    }
}
