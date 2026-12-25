use super::lyrics::read_local_lyrics;
use crate::error::{ServiceError, ServiceResult};
use crate::recommendation::{RecommendProfile, RecommendRequest, RecommendationService};
use music_local_store::{LocalTrack, LocalTrackPageParams, Store};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use url::Url;

#[derive(Debug, Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum LocalLibraryAction {
    GetMusicFolders,
    GetFolder {
        #[serde(default)]
        id: String,
        search_term: Option<String>,
    },
    GetAlbums(LocalTrackPageParams),
    GetAlbumDetail {
        id: String,
    },
    GetSongs(LocalTrackPageParams),
    GetSongDetail {
        id: String,
    },
    GetAlbumArtists(LocalTrackPageParams),
    GetArtists(LocalTrackPageParams),
    GetArtistDetail {
        id: String,
    },
    GetGenres(LocalTrackPageParams),
    GetFavoriteSongs(LocalTrackPageParams),
    GetRandomSongs {
        #[serde(default = "default_limit")]
        limit: usize,
        #[serde(default)]
        music_folder_ids: Vec<String>,
    },
    GetSimilarSongs {
        id: String,
        #[serde(default = "default_similar_limit")]
        limit: usize,
    },
    GetRelatedArtists {
        id: String,
        #[serde(default = "default_similar_limit")]
        limit: usize,
    },
    GetTopSongs {
        artist: String,
        artist_id: Option<String>,
        #[serde(default = "default_similar_limit")]
        limit: usize,
    },
    Search {
        query: String,
        #[serde(default = "default_search_limit")]
        album_limit: usize,
        #[serde(default = "default_search_limit")]
        artist_limit: usize,
        #[serde(default = "default_search_limit")]
        song_limit: usize,
    },
    SetFavorite {
        item_type: String,
        ids: Vec<String>,
        favorite: bool,
    },
    SetRating {
        item_type: String,
        ids: Vec<String>,
        rating: i64,
    },
    Scrobble {
        id: String,
        #[serde(default)]
        submission: bool,
    },
    GetPlaylists,
    GetPlaylistDetail {
        id: String,
    },
    CreatePlaylist {
        id: String,
        name: String,
        comment: Option<String>,
        #[serde(default)]
        public: bool,
        #[serde(default)]
        song_ids: Vec<String>,
    },
    UpdatePlaylist {
        id: String,
        name: Option<String>,
        comment: Option<String>,
        public: Option<bool>,
    },
    DeletePlaylist {
        id: String,
    },
    AddToPlaylist {
        id: String,
        song_ids: Vec<String>,
    },
    RemoveFromPlaylist {
        id: String,
        #[serde(default)]
        indices: Vec<usize>,
        #[serde(default)]
        song_ids: Vec<String>,
    },
    MovePlaylistItem {
        id: String,
        from_index: usize,
        to_index: usize,
    },
    SetPlaylistSongs {
        id: String,
        song_ids: Vec<String>,
    },
    GetPlayQueue,
    SavePlayQueue {
        track_ids: Vec<String>,
        current_index: i64,
        position_ms: i64,
    },
    GetStreamUrl {
        id: String,
    },
    GetLyrics {
        song_id: String,
    },
    BackfillGenres {
        track_id: String,
        genres: Vec<String>,
    },
    BackfillGenresBatch {
        items: Vec<BackfillGenresBatchItem>,
    },
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackfillGenresBatchItem {
    pub track_id: String,
    pub genres: Vec<String>,
}

fn default_limit() -> usize {
    50
}
fn default_similar_limit() -> usize {
    25
}
fn default_search_limit() -> usize {
    20
}

pub fn dispatch_query(
    store: &mut Store,
    library_id: &str,
    action: LocalLibraryAction,
) -> ServiceResult<Value> {
    let map_err = |e: music_local_store::StoreError| ServiceError::Other(e.to_string());
    match action {
        LocalLibraryAction::GetMusicFolders => {
            let folders = store
                .list_local_library_folders(library_id)
                .map_err(map_err)?;
            Ok(json!({ "items": folders }))
        }
        LocalLibraryAction::GetFolder { id, search_term } => {
            let view = store
                .local_folder_view(library_id, &id, search_term.as_deref())
                .map_err(map_err)?;
            Ok(serde_json::to_value(view).unwrap_or(Value::Null))
        }
        LocalLibraryAction::GetAlbums(params) => {
            let page = store.local_albums(library_id, &params).map_err(map_err)?;
            Ok(serde_json::to_value(page).unwrap_or(Value::Null))
        }
        LocalLibraryAction::GetAlbumDetail { id } => {
            let detail = store.local_album_detail(library_id, &id).map_err(map_err)?;
            Ok(serde_json::to_value(detail).unwrap_or(Value::Null))
        }
        LocalLibraryAction::GetSongs(params) => {
            let page = store.local_songs(library_id, &params).map_err(map_err)?;
            Ok(serde_json::to_value(page).unwrap_or(Value::Null))
        }
        LocalLibraryAction::GetSongDetail { id } => {
            let song = store.local_song_detail(library_id, &id).map_err(map_err)?;
            Ok(serde_json::to_value(song).unwrap_or(Value::Null))
        }
        LocalLibraryAction::GetAlbumArtists(params) => {
            let page = store
                .local_artists(library_id, &params, true)
                .map_err(map_err)?;
            Ok(serde_json::to_value(page).unwrap_or(Value::Null))
        }
        LocalLibraryAction::GetArtists(params) => {
            let page = store
                .local_artists(library_id, &params, false)
                .map_err(map_err)?;
            Ok(serde_json::to_value(page).unwrap_or(Value::Null))
        }
        LocalLibraryAction::GetArtistDetail { id } => {
            let detail = store
                .local_artist_detail(library_id, &id)
                .map_err(map_err)?;
            Ok(serde_json::to_value(detail).unwrap_or(Value::Null))
        }
        LocalLibraryAction::GetGenres(params) => {
            let page = store.local_genres(library_id, &params).map_err(map_err)?;
            Ok(serde_json::to_value(page).unwrap_or(Value::Null))
        }
        LocalLibraryAction::GetFavoriteSongs(mut params) => {
            params.favorite = Some(true);
            let page = store.local_songs(library_id, &params).map_err(map_err)?;
            Ok(serde_json::to_value(page).unwrap_or(Value::Null))
        }
        LocalLibraryAction::GetRandomSongs {
            limit,
            music_folder_ids,
        } => {
            let page = store
                .local_songs(
                    library_id,
                    &LocalTrackPageParams {
                        limit: Some(limit),
                        music_folder_ids,
                        sort_by: Some("random".into()),
                        ..Default::default()
                    },
                )
                .map_err(map_err)?;
            Ok(serde_json::to_value(page).unwrap_or(Value::Null))
        }
        LocalLibraryAction::GetSimilarSongs { id, limit } => {
            if store
                .local_song_detail(library_id, &id)
                .map_err(map_err)?
                .is_none()
            {
                return Ok(json!({ "items": [] }));
            }
            let rec = RecommendationService::default();
            let req = RecommendRequest {
                library_id: library_id.to_string(),
                profile: RecommendProfile::Related,
                seed_track_ids: vec![id],
                exclude_track_ids: Vec::new(),
                genre_filter: Vec::new(),
                language_filter: Vec::new(),
                limit,
                overrides: None,
                only_similar: false,
                now_ms: None,
            };
            let items = rec.recommend_songs_from_store(store, &req)?;
            let tracks_by_id: HashMap<String, LocalTrack> = store
                .list_tracks_for_recommendation(library_id)
                .map_err(map_err)?
                .into_iter()
                .map(|t| (t.id.clone(), t))
                .collect();
            let songs: Vec<LocalTrack> = items
                .into_iter()
                .filter_map(|item| tracks_by_id.get(&item.track_id).cloned())
                .collect();
            Ok(json!({ "items": songs }))
        }
        LocalLibraryAction::GetRelatedArtists { id, limit } => {
            let artists = store
                .local_related_artists(library_id, &id, limit)
                .map_err(map_err)?;
            Ok(json!({ "items": artists }))
        }
        LocalLibraryAction::GetTopSongs {
            artist,
            artist_id,
            limit,
        } => {
            let songs = store
                .local_top_songs(library_id, &artist, artist_id.as_deref(), limit)
                .map_err(map_err)?;
            Ok(json!({ "items": songs }))
        }
        LocalLibraryAction::Search {
            query,
            album_limit,
            artist_limit,
            song_limit,
        } => {
            let res = store
                .local_search(library_id, &query, album_limit, artist_limit, song_limit)
                .map_err(map_err)?;
            Ok(serde_json::to_value(res).unwrap_or(Value::Null))
        }
        LocalLibraryAction::SetFavorite {
            item_type,
            ids,
            favorite,
        } => {
            store
                .set_local_favorite(library_id, &item_type, &ids, favorite)
                .map_err(map_err)?;
            Ok(json!({ "ok": true }))
        }
        LocalLibraryAction::SetRating {
            item_type,
            ids,
            rating,
        } => {
            store
                .set_local_rating(library_id, &item_type, &ids, rating)
                .map_err(map_err)?;
            Ok(json!({ "ok": true }))
        }
        LocalLibraryAction::Scrobble { id, submission } => {
            store
                .record_local_scrobble(library_id, &id, submission)
                .map_err(map_err)?;
            Ok(json!({ "ok": true }))
        }
        LocalLibraryAction::GetPlaylists => {
            let items = store.local_playlists(library_id).map_err(map_err)?;
            Ok(json!({ "items": items, "totalRecordCount": items.len() }))
        }
        LocalLibraryAction::GetPlaylistDetail { id } => {
            let detail = store
                .local_playlist_detail(library_id, &id)
                .map_err(map_err)?;
            Ok(serde_json::to_value(detail).unwrap_or(Value::Null))
        }
        LocalLibraryAction::CreatePlaylist {
            id,
            name,
            comment,
            public,
            song_ids,
        } => {
            store
                .create_local_playlist(
                    library_id,
                    &id,
                    &name,
                    comment.as_deref(),
                    public,
                    &song_ids,
                )
                .map_err(map_err)?;
            Ok(json!({ "id": id, "name": name }))
        }
        LocalLibraryAction::UpdatePlaylist {
            id,
            name,
            comment,
            public,
        } => {
            let ok = store
                .update_local_playlist(library_id, &id, name.as_deref(), comment.as_deref(), public)
                .map_err(map_err)?;
            Ok(json!({ "ok": ok }))
        }
        LocalLibraryAction::DeletePlaylist { id } => {
            let ok = store
                .delete_local_playlist(library_id, &id)
                .map_err(map_err)?;
            Ok(json!({ "ok": ok }))
        }
        LocalLibraryAction::AddToPlaylist { id, song_ids } => {
            store
                .add_to_local_playlist(library_id, &id, &song_ids)
                .map_err(map_err)?;
            Ok(json!({ "ok": true }))
        }
        LocalLibraryAction::RemoveFromPlaylist {
            id,
            indices,
            song_ids,
        } => {
            store
                .remove_from_local_playlist(library_id, &id, &indices, &song_ids)
                .map_err(map_err)?;
            Ok(json!({ "ok": true }))
        }
        LocalLibraryAction::MovePlaylistItem {
            id,
            from_index,
            to_index,
        } => {
            store
                .move_local_playlist_item(library_id, &id, from_index, to_index)
                .map_err(map_err)?;
            Ok(json!({ "ok": true }))
        }
        LocalLibraryAction::SetPlaylistSongs { id, song_ids } => {
            store
                .set_local_playlist_songs(library_id, &id, &song_ids)
                .map_err(map_err)?;
            Ok(json!({ "ok": true }))
        }
        LocalLibraryAction::GetPlayQueue => {
            let queue = store.local_play_queue(library_id).map_err(map_err)?;
            Ok(serde_json::to_value(queue).unwrap_or(Value::Null))
        }
        LocalLibraryAction::SavePlayQueue {
            track_ids,
            current_index,
            position_ms,
        } => {
            store
                .save_local_play_queue(library_id, &track_ids, current_index, position_ms)
                .map_err(map_err)?;
            Ok(json!({ "ok": true }))
        }
        LocalLibraryAction::GetStreamUrl { id } => {
            let Some(track) = store.local_song_detail(library_id, &id).map_err(map_err)? else {
                return Err(ServiceError::InvalidRequest("Local track not found".into()));
            };
            let url = Url::from_file_path(Path::new(&track.path)).map_err(|()| {
                ServiceError::Other("Failed to convert local track path to URL".into())
            })?;
            Ok(json!({ "url": url.as_str() }))
        }
        LocalLibraryAction::GetLyrics { song_id } => {
            let Some(track) = store
                .local_song_detail(library_id, &song_id)
                .map_err(map_err)?
            else {
                return Ok(json!({ "lyrics": null }));
            };
            let lyrics = read_local_lyrics(Path::new(&track.path), track.lyrics.as_deref());
            Ok(json!({ "lyrics": lyrics }))
        }
        LocalLibraryAction::BackfillGenres { track_id, genres } => {
            let updated = store
                .backfill_local_track_genres(library_id, &track_id, &genres)
                .map_err(map_err)?;
            Ok(json!({ "updated": updated }))
        }
        LocalLibraryAction::BackfillGenresBatch { items } => {
            let pairs: Vec<(String, Vec<String>)> = items
                .into_iter()
                .map(|item| (item.track_id, item.genres))
                .collect();
            let updated_count = store
                .backfill_local_track_genres_batch(library_id, &pairs)
                .map_err(map_err)?;
            Ok(json!({ "updatedCount": updated_count }))
        }
    }
}
