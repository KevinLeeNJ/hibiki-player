use super::require_library_id;
use crate::services::{now_ms, parse, ServiceHub, SvcRes};
use music_desktop_services::cover_cache::ProxyConfig;
use music_desktop_services::recommendation::clap::remote_fetch::build_remote_http_client_with_proxy;
use music_desktop_services::recommendation::{ClapJobState, RemoteTrackAnalyzeInput};
use music_local_store::{RemoteTrackRecord, Store};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

fn load_proxy_config(hub: &ServiceHub) -> ProxyConfig {
    let Some(s) = hub.settings.lock().clone() else {
        return ProxyConfig::default();
    };
    let enabled = s
        .get("network_proxy_enabled")
        .and_then(|v| v.as_bool().or_else(|| v.as_str().map(|x| x == "true")))
        .unwrap_or(false);
    let url = s
        .get("network_proxy_url")
        .and_then(|v| v.as_str().map(str::to_string));
    ProxyConfig::normalized(enabled, url)
}

fn wire_failed_store(
    hub: &ServiceHub,
    extractor: &music_desktop_services::recommendation::ClapExtractor,
) {
    let Some(settings) = hub.settings.lock().clone() else {
        return;
    };
    let initial = settings
        .get("clap_failed_tracks")
        .and_then(|v| serde_json::from_value::<HashMap<String, String>>(v).ok())
        .unwrap_or_default();
    extractor.set_failed_store(
        initial,
        Arc::new(move |map| {
            if let Ok(val) = serde_json::to_value(map) {
                let _ = settings.set("clap_failed_tracks", val);
            }
        }),
    );
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AnalyzeRemoteTracksParams {
    library_id: String,
    tracks: Vec<RemoteTrackAnalyzeInput>,
    mode: String,
    #[serde(default)]
    clear_first: bool,
}

fn clear_library_clap_data(store: &mut Store, library_id: &str, model_version: &str) {
    let mut ids: HashSet<String> = store
        .list_tracks_for_recommendation(library_id)
        .map(|v| v.into_iter().map(|t| t.id).collect())
        .unwrap_or_default();
    if let Ok(embs) = store.list_track_embeddings(library_id, model_version) {
        ids.extend(embs.into_iter().map(|e| e.track_id));
    }
    let id_vec: Vec<String> = ids.into_iter().collect();
    let _ = store.delete_track_embeddings(library_id, &id_vec);
}

pub(super) async fn handle_analyze_remote_tracks(
    hub: &Arc<ServiceHub>,
    params: Option<Value>,
) -> SvcRes {
    let p: AnalyzeRemoteTracksParams = parse(params)?;
    let library_id = require_library_id(Some(p.library_id))?;
    if p.mode != "single" && p.mode != "batch" {
        return Err(("INVALID_REQUEST", "mode must be 'single' or 'batch'".into()));
    }
    let now = now_ms();
    let records: Vec<RemoteTrackRecord> = p
        .tracks
        .iter()
        .map(|t| t.to_remote_track_record(&library_id, now))
        .collect();
    {
        let mut guard = hub.store.lock();
        let store = guard
            .as_mut()
            .ok_or(("STORE_CLOSED", "Local store is not open".into()))?;
        store
            .upsert_remote_tracks(&records)
            .map_err(|e| ("STORE_ERROR", e.to_string()))?;
        if p.clear_first {
            clear_library_clap_data(store, &library_id, &hub.recommendation.clap_model_version);
            hub.clap_index.unload();
        }
    }

    let extractor = hub.clap_extractor.read().clone();
    wire_failed_store(hub, &extractor);
    let proxy_cfg = load_proxy_config(hub);
    let client = build_remote_http_client_with_proxy(&proxy_cfg)
        .map_err(|e| ("SERVICE_ERROR", e.to_string()))?;
    let store = Arc::clone(&hub.store);
    let clap_index = Arc::clone(&hub.clap_index);
    let tracks = p.tracks;
    if p.mode == "batch" {
        if p.clear_first {
            extractor.clear_failed(&library_id);
            extractor.cancel();
        } else if extractor.status().state == ClapJobState::Running {
            return Ok(json!({ "data": { "ok": true, "started": false } }));
        }
        tokio::spawn(async move {
            let _ = extractor
                .extract_remote_batch_with_client(store, &library_id, &tracks, &clap_index, client)
                .await;
        });
    } else {
        if extractor.status().state == ClapJobState::Running {
            return Ok(json!({ "data": { "ok": true, "started": false } }));
        }
        tokio::spawn(async move {
            for track in &tracks {
                let _ = extractor
                    .extract_remote_track(&store, &library_id, track, &clap_index, &client)
                    .await;
            }
        });
    }
    Ok(json!({ "data": { "ok": true, "started": true } }))
}
