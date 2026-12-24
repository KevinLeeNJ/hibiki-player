use super::{now_ms, parse, ServiceHub, SvcRes};
use music_desktop_services::recommendation::{
    build_remote_http_client, default_encoder, normalize_genre_tag, should_retrain, ClapBundleSpec,
    ClapEncoder, ClapExtractor, ClapJobState, ClapModelManager, GenreTextTable, Item2VecTrainer,
    ModelDownloadState, OnnxClapEncoder, RecommendRequest, RemoteTrackAnalyzeInput,
};
use music_local_store::{
    GenreCount, LocalAlbum, LocalArtistRef, LocalTrack, LocalTrackPageParams, PlaybackEventInput,
    PlaybackEventType, RemoteTrackRecord, Store,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

const ITEM2VEC_MODEL_VERSION: &str = "item2vec-v1";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LibraryIdParams {
    library_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecordPlaybackEventParams {
    library_id: String,
    session_id: String,
    track_id: String,
    played_ms: i64,
    duration_ms: i64,
    event_type: PlaybackEventType,
    #[serde(default)]
    created_at: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum ModelControlAction {
    Start,
    Pause,
    Rebuild,
    RetrainItem2Vec,
    Download,
    PauseDownload,
    CancelDownload,
    DeleteModel,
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModelControlParams {
    #[serde(default)]
    library_id: Option<String>,
    action: ModelControlAction,
    #[serde(default)]
    region_preset: Option<String>,
    #[serde(default)]
    mirror_base_url: Option<String>,
}

struct ResetFlagGuard<'a>(&'a AtomicBool);

impl Drop for ResetFlagGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

pub(super) async fn handle(hub: &Arc<ServiceHub>, method: &str, params: Option<Value>) -> SvcRes {
    match method {
        "recommendSongs" => handle_recommend_songs(hub, params).await,
        "recommendAlbums" => handle_recommend_albums(hub, params).await,
        "recordPlaybackEvent" => handle_record_playback_event(hub, params).await,
        "recommendationModelStatus" => handle_model_status(hub, params),
        "recommendationModelControl" => handle_model_control(hub, params),
        "recommendationGenres" => handle_genres(hub, params),
        "recommendationAnalyzeRemoteTracks" => handle_analyze_remote_tracks(hub, params).await,
        _ => Err((
            "UNSUPPORTED_METHOD",
            "Unsupported recommendation method".into(),
        )),
    }
}

async fn handle_recommend_songs(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let req: RecommendRequest = parse(params)?;
    let hub_clone = Arc::clone(hub);
    tokio::task::spawn_blocking(move || {
        let guard = hub_clone.store.lock();
        let store = guard
            .as_ref()
            .ok_or(("STORE_CLOSED", "Local store is not open".into()))?;
        let items = hub_clone
            .recommendation
            .recommend_songs_from_store(store, &req)
            .map_err(|e| ("SERVICE_ERROR", e.to_string()))?;
        let by_id: HashMap<String, LocalTrack> = store
            .list_tracks_for_recommendation(&req.library_id)
            .map_err(|e| ("STORE_ERROR", e.to_string()))?
            .into_iter()
            .map(|t| (t.id.clone(), t))
            .collect();
        let tracks: Vec<LocalTrack> = items
            .iter()
            .filter_map(|item| by_id.get(&item.track_id).cloned())
            .collect();
        Ok(json!({ "data": { "items": items, "tracks": tracks } }))
    })
    .await
    .map_err(|e| ("SERVICE_ERROR", format!("Recommendation task failed: {e}")))?
}

async fn handle_recommend_albums(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let req: RecommendRequest = parse(params)?;
    let hub_clone = Arc::clone(hub);
    tokio::task::spawn_blocking(move || {
        let guard = hub_clone.store.lock();
        let store = guard
            .as_ref()
            .ok_or(("STORE_CLOSED", "Local store is not open".into()))?;
        let items = hub_clone
            .recommendation
            .recommend_albums_from_store(store, &req)
            .map_err(|e| ("SERVICE_ERROR", e.to_string()))?;
        let mut by_id: HashMap<String, LocalAlbum> = store
            .local_albums(&req.library_id, &LocalTrackPageParams::default())
            .map_err(|e| ("STORE_ERROR", e.to_string()))?
            .items
            .into_iter()
            .map(|a| (a.id.clone(), a))
            .collect();
        if by_id.is_empty() {
            let remote = store
                .list_remote_tracks(&req.library_id)
                .map_err(|e| ("STORE_ERROR", e.to_string()))?;
            by_id = synthesize_remote_albums(&remote);
        }
        let albums: Vec<LocalAlbum> = items
            .iter()
            .filter_map(|item| by_id.get(&item.album_id).cloned())
            .collect();
        Ok(json!({ "data": { "items": items, "albums": albums } }))
    })
    .await
    .map_err(|e| ("SERVICE_ERROR", format!("Recommendation task failed: {e}")))?
}

async fn handle_record_playback_event(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: RecordPlaybackEventParams = parse(params)?;
    let hub_clone = Arc::clone(hub);
    let (library_id, retrain_triggered) = tokio::task::spawn_blocking(move || {
        let now = p.created_at.unwrap_or_else(now_ms);
        let trigger = {
            let mut guard = hub_clone.store.lock();
            let store = guard
                .as_mut()
                .ok_or(("STORE_CLOSED", "Local store is not open".into()))?;
            store
                .append_playback_event(&PlaybackEventInput {
                    library_id: &p.library_id,
                    session_id: &p.session_id,
                    track_id: &p.track_id,
                    played_ms: p.played_ms,
                    duration_ms: p.duration_ms,
                    event_type: p.event_type,
                    created_at: now,
                })
                .map_err(|e| ("STORE_ERROR", e.to_string()))?;
            store
                .prune_playback_events(&p.library_id, now)
                .map_err(|e| ("STORE_ERROR", e.to_string()))?;
            if p.event_type.is_positive() {
                hub_clone
                    .item2vec_events_since_train
                    .fetch_add(1, Ordering::AcqRel);
            }
            let has_existing = !store
                .list_item2vec_embeddings(&p.library_id)
                .map_err(|e| ("STORE_ERROR", e.to_string()))?
                .is_empty();
            let new_positive = hub_clone
                .item2vec_events_since_train
                .load(Ordering::Acquire);
            let total_positive = store
                .count_positive_events_since(&p.library_id, 0)
                .map_err(|e| ("STORE_ERROR", e.to_string()))?;
            let valid_playlists = store
                .playlist_track_sequences(&p.library_id)
                .map_err(|e| ("STORE_ERROR", e.to_string()))?
                .len();
            let last_trained = hub_clone.item2vec_last_trained_ms.load(Ordering::Acquire);
            let last_age = if last_trained > 0 {
                now.saturating_sub(last_trained)
            } else {
                i64::MAX
            };
            should_retrain(
                has_existing,
                new_positive,
                false,
                last_age,
                total_positive,
                valid_playlists,
            )
        };
        Ok::<_, (&'static str, String)>((p.library_id, trigger))
    })
    .await
    .map_err(|e| ("SERVICE_ERROR", format!("Playback event task failed: {e}")))??;

    let started = retrain_triggered && spawn_item2vec_retrain(Arc::clone(hub), library_id);
    Ok(json!({ "data": { "ok": true, "retrainTriggered": started } }))
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OptionalLibraryIdParams {
    #[serde(default)]
    library_id: Option<String>,
}

fn handle_model_status(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: OptionalLibraryIdParams = match params {
        Some(v) if !v.is_null() => serde_json::from_value(v)
            .map_err(|e| ("INVALID_REQUEST", format!("Invalid params: {e}")))?,
        _ => OptionalLibraryIdParams::default(),
    };
    let lib_id = p
        .library_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let (embedding_count, item2vec_count, classification_count) = if let Some(library_id) = lib_id {
        let guard = hub.store.lock();
        let store = guard
            .as_ref()
            .ok_or(("STORE_CLOSED", "Local store is not open".into()))?;
        let embeddings = store
            .list_track_embeddings(library_id, &hub.recommendation.clap_model_version)
            .map_err(|e| ("STORE_ERROR", e.to_string()))?
            .len();
        let i2v = store
            .list_item2vec_embeddings(library_id)
            .map_err(|e| ("STORE_ERROR", e.to_string()))?
            .len();
        let cls = store
            .list_track_classifications(library_id)
            .map_err(|e| ("STORE_ERROR", e.to_string()))?
            .len();
        (embeddings, i2v, cls)
    } else {
        (0, 0, 0)
    };
    let clap = hub.clap_extractor.read().status();
    let default_spec = ClapBundleSpec::for_region(None, None);
    let model_status = ensure_model_manager(hub, &default_spec).status();
    let model = json!({
        "state": model_status.state,
        "stage": model_status.stage,
        "version": model_status.version,
        "downloadedBytes": model_status.downloaded_bytes,
        "totalBytes": model_status.total_bytes,
        "modelPath": model_status.model_path,
        "lastError": model_status.last_error,
        "backend": clap.backend,
    });
    Ok(json!({
        "data": {
            "clap": clap,
            "model": model,
            "embeddingCount": embedding_count,
            "item2vecCount": item2vec_count,
            "classificationCount": classification_count,
        }
    }))
}

fn require_library_id(library_id: Option<String>) -> Result<String, (&'static str, String)> {
    library_id
        .filter(|id| !id.trim().is_empty())
        .ok_or(("INVALID_REQUEST", "Missing libraryId".into()))
}

fn resolve_model_data_dir(hub: &ServiceHub) -> PathBuf {
    hub.store_dir
        .lock()
        .clone()
        .unwrap_or_else(|| std::env::temp_dir().join("hibiki-player"))
}

fn ensure_model_manager(hub: &ServiceHub, spec: &ClapBundleSpec) -> ClapModelManager {
    let mut guard = hub.clap_model_manager.lock();
    if let Some(manager) = guard.as_ref() {
        return manager.clone();
    }
    let data_dir = resolve_model_data_dir(hub);
    let manager = ClapModelManager::new(&data_dir, &spec.model);
    *guard = Some(manager.clone());
    manager
}

fn build_clap_extractor(
    version: &str,
    model_path: Option<&Path>,
    genre_table_path: Option<&Path>,
    runtime_path: Option<&Path>,
) -> ClapExtractor {
    let encoder = match (model_path, runtime_path) {
        (Some(model), Some(rt)) if model.is_file() && rt.is_file() => {
            OnnxClapEncoder::from_file(model, Some(rt))
                .map(|e| Arc::new(e) as Arc<dyn ClapEncoder>)
                .unwrap_or_else(|_| default_encoder(Some(model)))
        }
        _ => default_encoder(model_path),
    };
    let genre_table = genre_table_path
        .filter(|p| p.is_file())
        .and_then(|p| GenreTextTable::load_from_path(p).ok())
        .map(Arc::new);
    ClapExtractor::new(version, encoder, genre_table)
}

fn spawn_model_download(hub: Arc<ServiceHub>, spec: ClapBundleSpec) {
    let manager = ensure_model_manager(&hub, &spec);
    if manager.status().state == ModelDownloadState::Downloading {
        return;
    }
    manager.mark_starting(spec.total_expected_bytes());
    tokio::spawn(async move {
        if let Ok(model_path) = manager.download_bundle(&spec).await {
            let genre_path = manager.genre_table_path(&spec.version);
            let runtime_path = manager.runtime_path(&spec.version);
            let version = spec.version.clone();
            let extractor = tokio::task::spawn_blocking(move || {
                build_clap_extractor(
                    &version,
                    Some(&model_path),
                    Some(&genre_path),
                    runtime_path.as_deref(),
                )
            })
            .await;
            if let Ok(new_extractor) = extractor {
                *hub.clap_extractor.write() = new_extractor;
            }
        }
    });
}

fn handle_model_control(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: ModelControlParams = parse(params)?;
    match p.action {
        ModelControlAction::Start => {
            let library_id = require_library_id(p.library_id)?;
            if hub.clap_extractor.read().status().state != ClapJobState::Running {
                spawn_clap_extract(Arc::clone(hub), library_id, false);
            }
        }
        ModelControlAction::Pause => {
            hub.clap_extractor.read().pause();
        }
        ModelControlAction::Rebuild => {
            let library_id = require_library_id(p.library_id)?;
            hub.clap_extractor.read().cancel();
            spawn_clap_extract(Arc::clone(hub), library_id, true);
        }
        ModelControlAction::RetrainItem2Vec => {
            let library_id = require_library_id(p.library_id)?;
            spawn_item2vec_retrain(Arc::clone(hub), library_id);
        }
        ModelControlAction::Download => {
            let spec = ClapBundleSpec::for_region(
                p.region_preset.as_deref(),
                p.mirror_base_url.as_deref(),
            );
            spawn_model_download(Arc::clone(hub), spec);
        }
        ModelControlAction::PauseDownload => {
            let spec = ClapBundleSpec::for_region(None, None);
            ensure_model_manager(hub, &spec).pause();
        }
        ModelControlAction::CancelDownload => {
            let spec = ClapBundleSpec::for_region(None, None);
            ensure_model_manager(hub, &spec).cancel();
        }
        ModelControlAction::DeleteModel => {
            hub.clap_extractor.read().cancel();
            let spec = ClapBundleSpec::for_region(
                p.region_preset.as_deref(),
                p.mirror_base_url.as_deref(),
            );
            ensure_model_manager(hub, &spec)
                .delete_model(&spec.version)
                .map_err(|e| ("SERVICE_ERROR", e.to_string()))?;
            *hub.clap_extractor.write() = ClapExtractor::new(
                hub.recommendation.clap_model_version.clone(),
                default_encoder(None),
                None,
            );
        }
    }
    Ok(json!({ "data": { "ok": true } }))
}

fn handle_genres(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: LibraryIdParams = parse(params)?;
    let guard = hub.store.lock();
    let store = guard
        .as_ref()
        .ok_or(("STORE_CLOSED", "Local store is not open".into()))?;
    let tracks = store
        .list_tracks_for_recommendation(&p.library_id)
        .map_err(|e| ("STORE_ERROR", e.to_string()))?;
    let classified: HashMap<String, String> = store
        .list_track_classifications(&p.library_id)
        .map_err(|e| ("STORE_ERROR", e.to_string()))?
        .into_iter()
        .map(|c| (c.track_id, c.primary_genre))
        .collect();

    let mut counts: HashMap<String, usize> = HashMap::new();
    for track in tracks {
        if let Some(primary) = classified.get(&track.id) {
            *counts.entry(primary.clone()).or_insert(0) += 1;
            continue;
        }
        let mut seen: HashSet<&str> = HashSet::new();
        for tag in &track.genres {
            if let Some(parent) = normalize_genre_tag(tag) {
                if seen.insert(parent) {
                    *counts.entry(parent.to_string()).or_insert(0) += 1;
                }
            }
        }
    }
    let mut items: Vec<GenreCount> = counts
        .into_iter()
        .map(|(genre_id, track_count)| GenreCount {
            genre_id,
            track_count,
        })
        .collect();
    items.sort_by(|a, b| {
        b.track_count
            .cmp(&a.track_count)
            .then_with(|| a.genre_id.cmp(&b.genre_id))
    });
    Ok(json!({ "data": { "items": items } }))
}

fn synthesize_remote_albums(tracks: &[RemoteTrackRecord]) -> HashMap<String, LocalAlbum> {
    let mut by_id: HashMap<String, LocalAlbum> = HashMap::new();
    for t in tracks {
        if t.album_id.is_empty() {
            continue;
        }
        let entry = by_id.entry(t.album_id.clone()).or_insert_with(|| {
            let artists = if t.artist_id.is_empty() && t.artist_name.is_empty() {
                Vec::new()
            } else {
                vec![LocalArtistRef {
                    id: t.artist_id.clone(),
                    name: t.artist_name.clone(),
                }]
            };
            LocalAlbum {
                id: t.album_id.clone(),
                name: t.album_name.clone(),
                sort_name: t.album_name.clone(),
                album_artist_id: t.artist_id.clone(),
                album_artist_name: t.artist_name.clone(),
                album_artists: artists.clone(),
                artists,
                genre: t.genres.first().cloned(),
                genres: t.genres.clone(),
                year: None,
                release_date: None,
                duration_ms: 0,
                song_count: 0,
                size_bytes: 0,
                cover_id: None,
                compilation: false,
                created_at: t.updated_at,
                updated_at: t.updated_at,
                favorite: false,
                starred_at: None,
                rating: None,
                rated_at: None,
                play_count: 0,
                last_played_at: None,
            }
        });
        entry.duration_ms += t.duration_ms;
        entry.song_count += 1;
        entry.play_count += t.play_count;
        entry.favorite |= t.favorite;
        entry.updated_at = entry.updated_at.max(t.updated_at);
        if let Some(lp) = t.last_played_at {
            entry.last_played_at = Some(entry.last_played_at.map_or(lp, |cur| cur.max(lp)));
        }
    }
    by_id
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
    let _ = store.delete_track_classifications(library_id, &id_vec);
}

async fn handle_analyze_remote_tracks(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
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
    let store = Arc::clone(&hub.store);
    let clap_index = Arc::clone(&hub.clap_index);
    let tracks = p.tracks;
    if p.mode == "batch" {
        if p.clear_first {
            extractor.cancel();
        } else if extractor.status().state == ClapJobState::Running {
            return Ok(json!({ "data": { "ok": true, "started": false } }));
        }
        tokio::spawn(async move {
            let _ = extractor
                .extract_remote_batch(store, &library_id, &tracks, &clap_index)
                .await;
        });
    } else {
        tokio::spawn(async move {
            let Ok(client) = build_remote_http_client() else {
                return;
            };
            for track in &tracks {
                let _ = extractor
                    .extract_remote_track(&store, &library_id, track, &clap_index, &client)
                    .await;
            }
        });
    }
    Ok(json!({ "data": { "ok": true, "started": true } }))
}

fn spawn_clap_extract(hub: Arc<ServiceHub>, library_id: String, clear_first: bool) {
    tokio::task::spawn_blocking(move || {
        let _run_guard = hub.clap_extract_lock.lock();
        if clear_first {
            let mut guard = hub.store.lock();
            if let Some(store) = guard.as_mut() {
                if let Ok(tracks) = store.list_tracks_for_recommendation(&library_id) {
                    let ids: Vec<String> = tracks.into_iter().map(|t| t.id).collect();
                    let _ = store.delete_track_embeddings(&library_id, &ids);
                    let _ = store.delete_track_classifications(&library_id, &ids);
                }
            }
            hub.clap_index.unload();
        }
        let extractor = hub.clap_extractor.read().clone();
        let mut guard = hub.store.lock();
        if let Some(store) = guard.as_mut() {
            let _ = extractor.extract_library(store, &library_id, &hub.clap_index);
        }
    });
}

fn spawn_item2vec_retrain(hub: Arc<ServiceHub>, library_id: String) -> bool {
    if hub.item2vec_retrain_running.swap(true, Ordering::AcqRel) {
        return false;
    }
    tokio::task::spawn_blocking(move || {
        let _guard = ResetFlagGuard(&hub.item2vec_retrain_running);
        let now = now_ms();
        let mut store_guard = hub.store.lock();
        if let Some(store) = store_guard.as_mut() {
            if Item2VecTrainer::default()
                .train_and_persist(
                    store,
                    &library_id,
                    ITEM2VEC_MODEL_VERSION,
                    now,
                    &hub.item2vec_index,
                )
                .is_ok()
            {
                hub.item2vec_events_since_train.store(0, Ordering::Release);
                hub.item2vec_last_trained_ms.store(now, Ordering::Release);
            }
        }
    });
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::Session;
    use music_local_store::{
        local_artist_id, track_artist_refs, LocalLibraryFolder, LocalTrack, TrackClassification,
    };
    use tokio::sync::oneshot;

    fn make_track(id: &str, title: &str, album_id: &str, artist: &str, genre: &str) -> LocalTrack {
        LocalTrack {
            id: id.into(),
            library_id: "lib-1".into(),
            folder_id: "fl-1".into(),
            path: format!("/music/{id}.flac"),
            rel_dir: String::new(),
            file_name: format!("{id}.flac"),
            mtime_ms: 1,
            size_bytes: 100,
            title: title.into(),
            sort_title: title.into(),
            album_id: album_id.into(),
            album_name: album_id.into(),
            album_sort_name: album_id.into(),
            artist_id: local_artist_id("lib-1", artist),
            artist_name: artist.into(),
            album_artist_id: local_artist_id("lib-1", artist),
            album_artist_name: artist.into(),
            artists: track_artist_refs("lib-1", artist),
            album_artists: track_artist_refs("lib-1", artist),
            genre: Some(genre.into()),
            genres: vec![genre.into()],
            year: Some(2024),
            release_date: None,
            track_number: 1,
            disc_number: 1,
            disc_subtitle: None,
            duration_ms: 180_000,
            bit_rate: 900,
            sample_rate: Some(44_100),
            bit_depth: Some(16),
            channels: Some(2),
            codec: Some("FLAC".into()),
            container: Some("flac".into()),
            bpm: Some(120),
            comment: None,
            compilation: false,
            rg_track_gain: None,
            rg_track_peak: None,
            rg_album_gain: None,
            rg_album_peak: None,
            lyrics: None,
            cover_id: Some(format!("cv-{id}")),
            created_at: 1,
            updated_at: 1,
            favorite: false,
            starred_at: None,
            rating: None,
            rated_at: None,
            play_count: 1,
            last_played_at: Some(10_000),
        }
    }

    fn rpc(session: &mut Session, method: &str, params: Option<Value>) -> Value {
        let (tx, rx) = oneshot::channel();
        session.handle_call(method, params, tx);
        rx.blocking_recv().expect("rpc reply").expect("rpc ok")
    }

    #[test]
    fn recommendation_rpc_endpoints_roundtrip_end_to_end() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db_path = dir.path().join("rec.sqlite");
        let mut session = Session::new();
        rpc(&mut session, "storeOpen", Some(json!({ "path": db_path })));
        rpc(
            &mut session,
            "settingsInit",
            Some(json!({ "storeDir": dir.path(), "defaults": {} })),
        );
        {
            let shared = session.shared_store();
            let mut guard = shared.lock();
            let store = guard.as_mut().expect("store open");
            store
                .register_local_library(
                    "lib-1",
                    "Test",
                    &[LocalLibraryFolder {
                        id: "fl-1".into(),
                        path: "/music".into(),
                        name: "Music".into(),
                    }],
                )
                .expect("register");
            store
                .upsert_local_tracks_and_covers(
                    &[
                        make_track("t1", "One", "a1", "Alpha", "Rock"),
                        make_track("t2", "Two", "a2", "Beta", "Synth-Pop"),
                        make_track("t3", "Three", "a3", "Gamma", "Alt Rock"),
                    ],
                    &[],
                )
                .expect("upsert tracks");
            store
                .upsert_track_classification(&TrackClassification {
                    library_id: "lib-1".into(),
                    track_id: "t1".into(),
                    model_version: "clap-htsat-v1".into(),
                    primary_genre: "electronic".into(),
                    primary_score: 0.9,
                    sub_genres: Vec::new(),
                    language: Some("en".into()),
                    language_source: Some("lyrics".into()),
                    updated_at: 100,
                })
                .expect("classify");
        }

        let songs = rpc(
            &mut session,
            "recommendSongs",
            Some(json!({
                "libraryId": "lib-1",
                "profile": "related",
                "seedTrackIds": ["t1"],
                "limit": 5
            })),
        );
        assert_eq!(songs["data"]["items"].as_array().unwrap().len(), 2);
        assert_eq!(songs["data"]["tracks"].as_array().unwrap().len(), 2);

        let albums = rpc(
            &mut session,
            "recommendAlbums",
            Some(json!({
                "libraryId": "lib-1",
                "profile": "home_hero",
                "seedTrackIds": ["t1"],
                "limit": 5
            })),
        );
        assert!(!albums["data"]["items"].as_array().unwrap().is_empty());
        assert_eq!(
            albums["data"]["items"].as_array().unwrap().len(),
            albums["data"]["albums"].as_array().unwrap().len()
        );

        let event = rpc(
            &mut session,
            "recordPlaybackEvent",
            Some(json!({
                "libraryId": "lib-1",
                "sessionId": "s1",
                "trackId": "t1",
                "playedMs": 180000,
                "durationMs": 180000,
                "eventType": "complete",
                "createdAt": 1000
            })),
        );
        assert_eq!(event["data"]["ok"], true);
        assert_eq!(event["data"]["retrainTriggered"], false);

        let status = rpc(
            &mut session,
            "recommendationModelStatus",
            Some(json!({ "libraryId": "lib-1" })),
        );
        assert_eq!(status["data"]["classificationCount"], 1);
        assert_eq!(status["data"]["embeddingCount"], 0);
        assert_eq!(status["data"]["model"]["state"], "missing");
        assert_eq!(status["data"]["model"]["stage"], "idle");
        assert_eq!(
            status["data"]["model"]["backend"],
            "acoustic_projection_fallback"
        );

        let control = rpc(
            &mut session,
            "recommendationModelControl",
            Some(json!({ "libraryId": "lib-1", "action": "pause" })),
        );
        assert_eq!(control["data"]["ok"], true);

        let pause_dl = rpc(
            &mut session,
            "recommendationModelControl",
            Some(json!({ "action": "pauseDownload" })),
        );
        assert_eq!(pause_dl["data"]["ok"], true);

        let cancel_dl = rpc(
            &mut session,
            "recommendationModelControl",
            Some(json!({ "action": "cancelDownload" })),
        );
        assert_eq!(cancel_dl["data"]["ok"], true);

        let model_dir = dir.path().join("models").join("clap").join("clap-htsat-v1");
        std::fs::create_dir_all(&model_dir).unwrap();
        std::fs::write(model_dir.join("model.onnx"), b"stub").unwrap();
        let delete_model = rpc(
            &mut session,
            "recommendationModelControl",
            Some(json!({ "action": "deleteModel" })),
        );
        assert_eq!(delete_model["data"]["ok"], true);
        assert!(!model_dir.exists());

        let (tx, rx) = oneshot::channel();
        session.handle_call(
            "recommendationModelControl",
            Some(json!({ "action": "start" })),
            tx,
        );
        let missing_lib_err = rx.blocking_recv().expect("rpc reply").unwrap_err();
        assert!(missing_lib_err.contains("INVALID_REQUEST"));

        let after_delete = rpc(
            &mut session,
            "recommendationModelStatus",
            Some(json!({ "libraryId": "lib-1" })),
        );
        assert_eq!(after_delete["data"]["model"]["state"], "missing");
        assert_eq!(after_delete["data"]["model"]["stage"], "idle");
        assert_eq!(after_delete["data"]["model"]["downloadedBytes"], 0);
        assert_eq!(
            after_delete["data"]["model"]["backend"],
            "acoustic_projection_fallback"
        );

        // Remote server mode: calling recommendationModelStatus without libraryId must succeed.
        let status_no_lib = rpc(&mut session, "recommendationModelStatus", None);
        assert_eq!(status_no_lib["data"]["model"]["state"], "missing");
        assert_eq!(status_no_lib["data"]["embeddingCount"], 0);

        let genres = rpc(
            &mut session,
            "recommendationGenres",
            Some(json!({ "libraryId": "lib-1" })),
        );
        let items = genres["data"]["items"].as_array().unwrap();
        let count_for = |id: &str| {
            items
                .iter()
                .find(|g| g["genreId"] == id)
                .and_then(|g| g["trackCount"].as_u64())
                .unwrap_or(0)
        };
        assert_eq!(count_for("electronic"), 1);
        assert_eq!(count_for("pop"), 1);
        assert_eq!(count_for("rock"), 1);
    }

    #[test]
    fn cloud_library_remote_tracks_rpc_flow() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db_path = dir.path().join("cloud_rec.sqlite");
        let mut session = Session::new();
        rpc(&mut session, "storeOpen", Some(json!({ "path": db_path })));
        rpc(
            &mut session,
            "settingsInit",
            Some(json!({ "storeDir": dir.path(), "defaults": {} })),
        );

        let analyze = rpc(
            &mut session,
            "recommendationAnalyzeRemoteTracks",
            Some(json!({
                "libraryId": "srv-cloud-1",
                "mode": "batch",
                "clearFirst": true,
                "tracks": [
                    {
                        "trackId": "rt1",
                        "title": "Cloud One",
                        "artistId": "ar1",
                        "artistName": "Cloud Artist",
                        "albumId": "alb1",
                        "albumName": "Cloud Album 1",
                        "genres": ["Rock"],
                        "durationMs": 200000,
                        "playCount": 3,
                        "fingerprint": "fp1",
                        "clipUrls": []
                    },
                    {
                        "trackId": "rt2",
                        "title": "Cloud Two",
                        "artistId": "ar2",
                        "artistName": "Other Artist",
                        "albumId": "alb2",
                        "albumName": "Cloud Album 2",
                        "genres": ["Electronic"],
                        "durationMs": 180000,
                        "playCount": 1,
                        "fingerprint": "fp2",
                        "clipUrls": []
                    }
                ]
            })),
        );
        assert_eq!(analyze["data"]["ok"], true);

        let songs = rpc(
            &mut session,
            "recommendSongs",
            Some(json!({
                "libraryId": "srv-cloud-1",
                "profile": "related",
                "seedTrackIds": ["rt1"],
                "limit": 5
            })),
        );
        assert_eq!(songs["data"]["items"].as_array().unwrap().len(), 1);
        assert_eq!(songs["data"]["tracks"].as_array().unwrap().len(), 1);

        let albums = rpc(
            &mut session,
            "recommendAlbums",
            Some(json!({
                "libraryId": "srv-cloud-1",
                "profile": "home_hero",
                "seedTrackIds": ["rt1"],
                "limit": 5
            })),
        );
        assert!(!albums["data"]["items"].as_array().unwrap().is_empty());
        assert_eq!(
            albums["data"]["items"].as_array().unwrap().len(),
            albums["data"]["albums"].as_array().unwrap().len()
        );

        let genres = rpc(
            &mut session,
            "recommendationGenres",
            Some(json!({ "libraryId": "srv-cloud-1" })),
        );
        assert_eq!(genres["data"]["items"].as_array().unwrap().len(), 2);

        let status = rpc(
            &mut session,
            "recommendationModelStatus",
            Some(json!({ "libraryId": "srv-cloud-1" })),
        );
        assert_eq!(status["data"]["embeddingCount"], 0);
        assert_eq!(status["data"]["item2vecCount"], 0);
        assert_eq!(status["data"]["classificationCount"], 0);
    }
}
