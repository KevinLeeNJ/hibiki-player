pub(crate) mod genre_backfill;
mod model_control;
mod remote_analysis;

use super::{now_ms, parse, ServiceHub, SvcRes};
use music_desktop_services::recommendation::{
    canonicalize_genre_id, should_retrain, Item2VecTrainer, RecommendRequest,
};
use music_local_store::{
    LocalAlbum, LocalArtistRef, LocalTrack, LocalTrackPageParams, PlaybackEventInput,
    PlaybackEventType, RemoteTrackRecord,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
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

struct ResetFlagGuard<'a>(&'a AtomicBool);

impl Drop for ResetFlagGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetTrackGenresParams {
    library_id: String,
    track_ids: Vec<String>,
    primary_genre: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClearTrackGenresParams {
    library_id: String,
    track_ids: Vec<String>,
}

pub(super) async fn handle(hub: &Arc<ServiceHub>, method: &str, params: Option<Value>) -> SvcRes {
    match method {
        "recommendSongs" => handle_recommend_songs(hub, params).await,
        "recommendAlbums" => handle_recommend_albums(hub, params).await,
        "recordPlaybackEvent" => handle_record_playback_event(hub, params).await,
        "recommendationModelStatus" => model_control::handle_model_status(hub, params),
        "recommendationModelControl" => model_control::handle_model_control(hub, params),
        "recommendationGenres" => handle_genres(hub, params),
        "recommendationGetClassifications" => handle_get_classifications(hub, params),
        "recommendationSetTrackGenres" => handle_set_track_genres(hub, params),
        "recommendationClearTrackGenres" => handle_clear_track_genres(hub, params),
        "recommendationAnalyzeRemoteTracks" => {
            remote_analysis::handle_analyze_remote_tracks(hub, params).await
        }
        "recommendationResolveGenres" => genre_backfill::handle_resolve_genres(hub, params).await,
        "recommendationStartGenreBackfill" => {
            genre_backfill::handle_start_backfill(hub, params).await
        }
        "recommendationGenreBackfillStatus" => genre_backfill::handle_backfill_status(hub),
        _ => Err((
            "UNSUPPORTED_METHOD",
            "Unsupported recommendation method".into(),
        )),
    }
}

pub(super) fn require_library_id(
    library_id: Option<String>,
) -> Result<String, (&'static str, String)> {
    library_id
        .filter(|id| !id.trim().is_empty())
        .ok_or(("INVALID_REQUEST", "Missing libraryId".into()))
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

fn handle_genres(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: LibraryIdParams = parse(params)?;
    let guard = hub.store.lock();
    let store = guard
        .as_ref()
        .ok_or(("STORE_CLOSED", "Local store is not open".into()))?;
    // 100% classification-driven: never fall back to raw embedded file tags.
    let items = store
        .aggregate_classification_genres(&p.library_id)
        .map_err(|e| ("STORE_ERROR", e.to_string()))?;
    Ok(json!({ "data": { "items": items } }))
}

fn handle_get_classifications(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: LibraryIdParams = parse(params)?;
    let guard = hub.store.lock();
    let store = guard
        .as_ref()
        .ok_or(("STORE_CLOSED", "Local store is not open".into()))?;
    let items = store
        .list_track_classifications(&p.library_id)
        .map_err(|e| ("STORE_ERROR", e.to_string()))?;
    Ok(json!({ "data": { "items": items } }))
}

fn handle_set_track_genres(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: SetTrackGenresParams = parse(params)?;
    let primary = canonicalize_genre_id(&p.primary_genre)
        .ok_or(("INVALID_REQUEST", "Invalid primary genre ID".into()))?;
    let mut guard = hub.store.lock();
    let store = guard
        .as_mut()
        .ok_or(("STORE_CLOSED", "Local store is not open".into()))?;
    let updated = store
        .set_manual_track_classifications(&p.library_id, &p.track_ids, primary, None, now_ms())
        .map_err(|e| ("STORE_ERROR", e.to_string()))?;
    Ok(json!({ "data": { "ok": true, "updated": updated } }))
}

fn handle_clear_track_genres(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: ClearTrackGenresParams = parse(params)?;
    let mut guard = hub.store.lock();
    let store = guard
        .as_mut()
        .ok_or(("STORE_CLOSED", "Local store is not open".into()))?;
    let cleared = store
        .clear_manual_track_classifications(&p.library_id, &p.track_ids)
        .map_err(|e| ("STORE_ERROR", e.to_string()))?;
    Ok(json!({ "data": { "ok": true, "cleared": cleared } }))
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

pub(super) fn spawn_item2vec_retrain(hub: Arc<ServiceHub>, library_id: String) -> bool {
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
mod tests;
