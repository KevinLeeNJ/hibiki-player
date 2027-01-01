use super::require_library_id;
use crate::services::{now_ms, parse, ServiceHub, SvcRes};
use music_desktop_services::recommendation::{
    GenreResolveInput, GenreResolveOutcome, GENRE_MODEL_VERSION,
};
use music_local_store::{RemoteTrackRecord, Store};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Semaphore;
use tokio::task::JoinSet;

const BACKFILL_TRACK_GAP: Duration = Duration::from_millis(50);
const BACKFILL_GROUP_CONCURRENCY: usize = 4;

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenreBackfillStatus {
    pub running: bool,
    pub library_id: Option<String>,
    pub processed: usize,
    pub total: usize,
    pub resolved: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TrackGenreInput {
    track_id: String,
    title: String,
    #[serde(default)]
    artist: Option<String>,
    #[serde(default)]
    album: Option<String>,
    #[serde(default)]
    duration_ms: Option<u64>,
    #[serde(default)]
    embedded_genres: Vec<String>,
}

impl TrackGenreInput {
    fn into_resolve_input(self, library_id: &str) -> GenreResolveInput {
        GenreResolveInput {
            library_id: library_id.to_string(),
            track_id: self.track_id,
            title: self.title,
            artist: self.artist,
            album: self.album,
            duration_ms: self.duration_ms,
            embedded_genres: self.embedded_genres,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResolveGenresParams {
    library_id: String,
    tracks: Vec<TrackGenreInput>,
    #[serde(default)]
    concurrent: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StartBackfillParams {
    library_id: String,
    #[serde(default)]
    tracks: Option<Vec<TrackGenreInput>>,
}

pub(super) async fn handle_resolve_genres(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: ResolveGenresParams = parse(params)?;
    let library_id = require_library_id(Some(p.library_id))?;
    let concurrent = p.concurrent.unwrap_or(p.tracks.len() <= 2);
    let client = hub.streaming.http_client();
    let mut items: Vec<GenreResolveOutcome> = Vec::with_capacity(p.tracks.len());
    for track in p.tracks {
        if track.track_id.trim().is_empty() || track.title.trim().is_empty() {
            continue;
        }
        let input = track.into_resolve_input(&library_id);
        let outcome = hub
            .genre_resolver
            .resolve_track(&hub.store, &client, &input, concurrent)
            .await;
        items.push(outcome);
    }
    Ok(json!({ "data": { "items": items } }))
}

pub(super) fn handle_backfill_status(hub: &Arc<ServiceHub>) -> SvcRes {
    let status = hub.genre_backfill_status.lock().clone();
    Ok(json!({ "data": status }))
}

pub(super) async fn handle_start_backfill(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: StartBackfillParams = parse(params)?;
    let library_id = require_library_id(Some(p.library_id))?;

    let pending = {
        let mut guard = hub.store.lock();
        let store = guard
            .as_mut()
            .ok_or(("STORE_CLOSED", "Local store is not open".into()))?;
        if let Some(tracks) = p.tracks {
            sync_remote_albums_if_needed(store, &library_id, &tracks);
            collect_pending_from_inputs(store, &library_id, tracks)?
        } else {
            collect_pending_from_store(store, &library_id)?
        }
    };

    if pending.is_empty() {
        return Ok(json!({ "data": { "ok": true, "started": false, "queued": 0 } }));
    }
    if hub
        .genre_backfill_running
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Ok(json!({ "data": { "ok": true, "started": false, "queued": pending.len() } }));
    }

    hub.genre_backfill_cancel.store(false, Ordering::Release);
    let queued = pending.len();
    *hub.genre_backfill_status.lock() = GenreBackfillStatus {
        running: true,
        library_id: Some(library_id.clone()),
        processed: 0,
        total: queued,
        resolved: 0,
    };

    let hub_bg = Arc::clone(hub);
    tokio::spawn(async move {
        let client = hub_bg.streaming.http_client();
        let groups = group_pending_by_album(pending);
        let sem = Arc::new(Semaphore::new(BACKFILL_GROUP_CONCURRENCY));
        let mut join_set: JoinSet<()> = JoinSet::new();

        for group in groups {
            if hub_bg.genre_backfill_cancel.load(Ordering::Acquire) {
                break;
            }
            let Ok(permit) = Arc::clone(&sem).acquire_owned().await else {
                break;
            };
            let hub_task = Arc::clone(&hub_bg);
            let client_task = client.clone();
            join_set.spawn(async move {
                let _permit = permit;
                for input in group {
                    if hub_task.genre_backfill_cancel.load(Ordering::Acquire) {
                        break;
                    }
                    let outcome = hub_task
                        .genre_resolver
                        .resolve_track(&hub_task.store, &client_task, &input, false)
                        .await;
                    {
                        let mut st = hub_task.genre_backfill_status.lock();
                        st.processed += 1;
                        if outcome.primary_genre.is_some() {
                            st.resolved += 1;
                        }
                    }
                    if !outcome.cached {
                        tokio::time::sleep(BACKFILL_TRACK_GAP).await;
                    }
                }
            });
        }
        while join_set.join_next().await.is_some() {}
        hub_bg.genre_backfill_status.lock().running = false;
        hub_bg
            .genre_backfill_running
            .store(false, Ordering::Release);
    });

    Ok(json!({ "data": { "ok": true, "started": true, "queued": queued } }))
}

/// Groups pending tracks by normalized `(artist, album)` so track #1 populates the
/// album-level genre cache and tracks #2..N resolve from cache in <1ms without extra HTTP calls.
pub(crate) fn group_pending_by_album(
    pending: Vec<GenreResolveInput>,
) -> Vec<Vec<GenreResolveInput>> {
    let mut grouped: HashMap<(String, String), Vec<GenreResolveInput>> = HashMap::new();
    let mut singles: Vec<Vec<GenreResolveInput>> = Vec::new();
    for item in pending {
        let artist = item
            .artist
            .as_deref()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        let album = item
            .album
            .as_deref()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        if !artist.is_empty() && !album.is_empty() {
            grouped.entry((artist, album)).or_default().push(item);
        } else {
            singles.push(vec![item]);
        }
    }
    let mut groups: Vec<Vec<GenreResolveInput>> = grouped.into_values().collect();
    groups.sort_by_key(|a| std::cmp::Reverse(a.len()));
    groups.extend(singles);
    groups
}

fn current_v2_or_locked_ids(
    store: &Store,
    library_id: &str,
) -> Result<HashSet<String>, (&'static str, String)> {
    let existing = store
        .list_track_classifications(library_id)
        .map_err(|e| ("STORE_ERROR", e.to_string()))?;
    Ok(existing
        .into_iter()
        .filter(|c| c.is_locked || c.model_version == GENRE_MODEL_VERSION)
        .map(|c| c.track_id)
        .collect())
}

fn collect_pending_from_inputs(
    store: &Store,
    library_id: &str,
    tracks: Vec<TrackGenreInput>,
) -> Result<Vec<GenreResolveInput>, (&'static str, String)> {
    let skip = current_v2_or_locked_ids(store, library_id)?;
    Ok(tracks
        .into_iter()
        .filter(|t| {
            !t.track_id.trim().is_empty()
                && !t.title.trim().is_empty()
                && !skip.contains(&t.track_id)
        })
        .map(|t| t.into_resolve_input(library_id))
        .collect())
}

fn collect_pending_from_store(
    store: &Store,
    library_id: &str,
) -> Result<Vec<GenreResolveInput>, (&'static str, String)> {
    let skip = current_v2_or_locked_ids(store, library_id)?;
    let tracks = store
        .list_tracks_for_recommendation(library_id)
        .map_err(|e| ("STORE_ERROR", e.to_string()))?;
    Ok(tracks
        .into_iter()
        .filter(|t| !t.id.trim().is_empty() && !t.title.trim().is_empty() && !skip.contains(&t.id))
        .map(|t| GenreResolveInput {
            library_id: library_id.to_string(),
            track_id: t.id,
            title: t.title,
            artist: (!t.artist_name.trim().is_empty()).then_some(t.artist_name),
            album: (!t.album_name.trim().is_empty()).then_some(t.album_name),
            duration_ms: (t.duration_ms > 0).then_some(t.duration_ms as u64),
            embedded_genres: t.genres,
        })
        .collect())
}

fn sync_remote_albums_if_needed(store: &mut Store, library_id: &str, tracks: &[TrackGenreInput]) {
    let Ok(existing) = store.list_remote_tracks(library_id) else {
        return;
    };
    if existing.is_empty() {
        return;
    }
    let now = now_ms();
    let mut updates: Vec<RemoteTrackRecord> = Vec::new();
    let existing_by_id: std::collections::HashMap<&str, &RemoteTrackRecord> =
        existing.iter().map(|r| (r.id.as_str(), r)).collect();
    for t in tracks {
        let Some(alb) = t.album.as_deref().map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        if let Some(rec) = existing_by_id.get(t.track_id.as_str()) {
            if rec.album_name.trim().is_empty() {
                let mut cloned = (*rec).clone();
                cloned.album_name = alb.to_string();
                cloned.updated_at = now;
                updates.push(cloned);
            }
        }
    }
    if !updates.is_empty() {
        let _ = store.upsert_remote_tracks(&updates);
    }
}

#[cfg(test)]
mod backfill_group_tests {
    use super::*;

    fn mk(id: &str, artist: Option<&str>, album: Option<&str>) -> GenreResolveInput {
        GenreResolveInput {
            library_id: "lib".into(),
            track_id: id.into(),
            title: id.into(),
            artist: artist.map(str::to_string),
            album: album.map(str::to_string),
            duration_ms: None,
            embedded_genres: Vec::new(),
        }
    }

    #[test]
    fn groups_same_album_tracks_largest_first_and_keeps_singles_separate() {
        let input = vec![
            mk("s1", Some("Solo"), None),
            mk("a1", Some("Artist A"), Some("Album 1")),
            mk("b1", Some("Artist B"), Some("Album 2")),
            mk("a2", Some(" artist a "), Some("ALBUM 1")),
            mk("a3", Some("Artist A"), Some("Album 1")),
        ];
        let groups = group_pending_by_album(input);
        assert_eq!(groups.len(), 3);
        assert_eq!(groups[0].len(), 3);
        assert_eq!(groups[1].len(), 1);
        assert_eq!(groups[2].len(), 1);
    }
}
