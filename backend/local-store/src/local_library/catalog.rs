mod related;

use super::artists::{track_all_artist_refs, track_artist_refs};
use super::model::*;
use super::{check_non_empty, row_to_track, TRACK_SELECT_SQL};
use crate::{Store, StoreError};
use rusqlite::{params, OptionalExtension};
use std::collections::{BTreeMap, HashMap, HashSet};

#[derive(Default)]
struct AlbumAgg {
    album: Option<LocalAlbum>,
    genre_set: HashSet<String>,
    artist_refs: Vec<LocalArtistRef>,
    artist_ref_ids: HashSet<String>,
    track_play_sum: i64,
    track_last_played: Option<i64>,
}

fn is_desc(order: Option<&str>) -> bool {
    order.is_some_and(|o| o.eq_ignore_ascii_case("desc"))
}

fn paginate<T>(mut items: Vec<T>, start_index: usize, limit: Option<usize>) -> PageResult<T> {
    let total = items.len();
    let start = start_index.min(total);
    let end = match limit {
        Some(l) if l > 0 => start.saturating_add(l).min(total),
        _ => total,
    };
    let page = if start < end {
        items.drain(start..end).collect()
    } else {
        Vec::new()
    };
    PageResult {
        items: page,
        start_index: start,
        total_record_count: total,
    }
}

fn matches_term(term: Option<&str>, haystacks: &[&str]) -> bool {
    let Some(t) = term.map(str::trim).filter(|s| !s.is_empty()) else {
        return true;
    };
    let needle = t.to_lowercase();
    haystacks.iter().any(|h| h.to_lowercase().contains(&needle))
}

fn track_matches_artist_id(track: &LocalTrack, target_id: &str) -> bool {
    track.artist_id == target_id
        || track.album_artist_id == target_id
        || track_all_artist_refs(track, true)
            .iter()
            .any(|r| r.id == target_id)
}

fn track_matches_common(track: &LocalTrack, q: &LocalTrackPageParams) -> bool {
    if !q.music_folder_ids.is_empty() && !q.music_folder_ids.contains(&track.folder_id) {
        return false;
    }
    if !q.album_ids.is_empty() && !q.album_ids.contains(&track.album_id) {
        return false;
    }
    if !q.artist_ids.is_empty()
        && !q
            .artist_ids
            .iter()
            .any(|aid| track_matches_artist_id(track, aid))
    {
        return false;
    }
    if !q.genre_ids.is_empty() {
        let wanted: HashSet<String> = q.genre_ids.iter().map(|g| g.to_lowercase()).collect();
        let has_genre = track
            .genres
            .iter()
            .any(|g| wanted.contains(&g.to_lowercase()))
            || track
                .genre
                .as_deref()
                .is_some_and(|g| wanted.contains(&g.to_lowercase()));
        if !has_genre {
            return false;
        }
    }
    if q.min_year.is_some_and(|min| track.year.unwrap_or(0) < min) {
        return false;
    }
    if q.max_year
        .is_some_and(|max| track.year.unwrap_or(i64::MAX) > max)
    {
        return false;
    }
    true
}

fn deterministic_hash(seed: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in seed.bytes() {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

struct UserDataRow {
    favorite: bool,
    starred_at: Option<i64>,
    rating: Option<i64>,
    rated_at: Option<i64>,
    play_count: i64,
    last_played_at: Option<i64>,
}

struct ArtistAgg {
    name: String,
    albums: HashSet<String>,
    song_count: i64,
    duration_ms: i64,
    cover_id: Option<String>,
    play_count: i64,
    last_played_at: Option<i64>,
}

fn load_user_data_map(
    store: &Store,
    library_id: &str,
    item_type: &str,
) -> Result<HashMap<String, UserDataRow>, StoreError> {
    let mut stmt = store.connection.prepare(
        "SELECT item_id, favorite, starred_at, rating, rated_at, play_count, last_played_at
         FROM local_user_data WHERE library_id = ?1 AND item_type = ?2",
    )?;
    let rows = stmt.query_map(params![library_id, item_type], |row| {
        Ok((
            row.get::<_, String>(0)?,
            UserDataRow {
                favorite: row.get::<_, i64>(1)? != 0,
                starred_at: row.get::<_, Option<i64>>(2)?,
                rating: row.get::<_, Option<i64>>(3)?,
                rated_at: row.get::<_, Option<i64>>(4)?,
                play_count: row.get::<_, i64>(5)?,
                last_played_at: row.get::<_, Option<i64>>(6)?,
            },
        ))
    })?;
    let mut map = HashMap::new();
    for row in rows {
        let (id, val) = row?;
        map.insert(id, val);
    }
    Ok(map)
}

fn load_library_tracks(store: &Store, library_id: &str) -> Result<Vec<LocalTrack>, StoreError> {
    check_non_empty(library_id, "library_id is required")?;
    let sql = format!("{TRACK_SELECT_SQL} WHERE t.library_id = ?1");
    let mut stmt = store.connection.prepare(&sql)?;
    let rows = stmt.query_map(params![library_id], row_to_track)?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

fn build_albums(
    store: &Store,
    library_id: &str,
    tracks: &[LocalTrack],
) -> Result<Vec<LocalAlbum>, StoreError> {
    let album_ud = load_user_data_map(store, library_id, "album")?;
    let mut map: HashMap<String, AlbumAgg> = HashMap::new();
    for t in tracks {
        let entry = map.entry(t.album_id.clone()).or_default();
        for g in &t.genres {
            entry.genre_set.insert(g.clone());
        }
        for r in track_all_artist_refs(t, true) {
            if entry.artist_ref_ids.insert(r.id.clone()) {
                entry.artist_refs.push(r);
            }
        }
        entry.track_play_sum += t.play_count;
        if let Some(lp) = t.last_played_at {
            entry.track_last_played = Some(entry.track_last_played.map_or(lp, |cur| cur.max(lp)));
        }
        match &mut entry.album {
            None => {
                let ud = album_ud.get(&t.album_id);
                entry.album = Some(LocalAlbum {
                    id: t.album_id.clone(),
                    name: t.album_name.clone(),
                    sort_name: t.album_sort_name.clone(),
                    album_artist_id: t.album_artist_id.clone(),
                    album_artist_name: t.album_artist_name.clone(),
                    artists: Vec::new(),
                    album_artists: track_artist_refs(&t.library_id, &t.album_artist_name),
                    genre: t.genre.clone(),
                    genres: Vec::new(),
                    year: t.year,
                    release_date: t.release_date.clone(),
                    duration_ms: t.duration_ms,
                    song_count: 1,
                    size_bytes: t.size_bytes,
                    cover_id: t.cover_id.clone(),
                    compilation: t.compilation,
                    created_at: t.created_at,
                    updated_at: t.updated_at,
                    favorite: ud.is_some_and(|u| u.favorite),
                    starred_at: ud.and_then(|u| u.starred_at),
                    rating: ud.and_then(|u| u.rating),
                    rated_at: ud.and_then(|u| u.rated_at),
                    play_count: ud.map_or(0, |u| u.play_count),
                    last_played_at: ud.and_then(|u| u.last_played_at),
                });
            }
            Some(a) => {
                a.duration_ms += t.duration_ms;
                a.song_count += 1;
                a.size_bytes += t.size_bytes;
                a.compilation |= t.compilation;
                a.created_at = a.created_at.min(t.created_at);
                a.updated_at = a.updated_at.max(t.updated_at);
                if a.cover_id.is_none() {
                    a.cover_id = t.cover_id.clone();
                }
                if a.year.is_none() {
                    a.year = t.year;
                }
                if a.release_date.is_none() {
                    a.release_date = t.release_date.clone();
                }
            }
        }
    }
    let mut out = Vec::with_capacity(map.len());
    for mut agg in map.into_values() {
        if let Some(mut album) = agg.album.take() {
            let mut genres: Vec<String> = agg.genre_set.into_iter().collect();
            genres.sort_by_key(|a| a.to_lowercase());
            if album.genre.is_none() {
                album.genre = genres.first().cloned();
            }
            album.genres = genres;
            album.artists = agg.artist_refs;
            album.play_count = album.play_count.max(agg.track_play_sum);
            if let Some(lp) = agg.track_last_played {
                album.last_played_at = Some(album.last_played_at.map_or(lp, |cur| cur.max(lp)));
            }
            out.push(album);
        }
    }
    Ok(out)
}

fn sort_albums(albums: &mut [LocalAlbum], sort_by: Option<&str>, desc: bool) {
    let key = sort_by.unwrap_or("name").to_ascii_lowercase();
    albums.sort_by(|a, b| {
        let ord = match key.as_str() {
            "id" => a.id.cmp(&b.id),
            "albumartist" => a
                .album_artist_name
                .to_lowercase()
                .cmp(&b.album_artist_name.to_lowercase())
                .then_with(|| a.sort_name.to_lowercase().cmp(&b.sort_name.to_lowercase())),
            "duration" => a.duration_ms.cmp(&b.duration_ms),
            "favorited" | "starred" => a
                .favorite
                .cmp(&b.favorite)
                .then_with(|| a.starred_at.cmp(&b.starred_at)),
            "playcount" => a.play_count.cmp(&b.play_count),
            "rating" => a.rating.unwrap_or(0).cmp(&b.rating.unwrap_or(0)),
            "recentlyadded" => a.created_at.cmp(&b.created_at),
            "recentlyplayed" => a
                .last_played_at
                .unwrap_or(0)
                .cmp(&b.last_played_at.unwrap_or(0)),
            "releasedate" | "year" => a.year.unwrap_or(0).cmp(&b.year.unwrap_or(0)),
            "songcount" => a.song_count.cmp(&b.song_count),
            "random" => deterministic_hash(&a.id).cmp(&deterministic_hash(&b.id)),
            _ => a.sort_name.to_lowercase().cmp(&b.sort_name.to_lowercase()),
        };
        if desc {
            ord.reverse()
        } else {
            ord
        }
    });
}

fn sort_songs(songs: &mut [LocalTrack], sort_by: Option<&str>, desc: bool) {
    let key = sort_by.unwrap_or("name").to_ascii_lowercase();
    songs.sort_by(|a, b| {
        let ord = match key.as_str() {
            "id" => a.id.cmp(&b.id),
            "album" => a
                .album_sort_name
                .to_lowercase()
                .cmp(&b.album_sort_name.to_lowercase())
                .then_with(|| a.disc_number.cmp(&b.disc_number))
                .then_with(|| a.track_number.cmp(&b.track_number)),
            "albumartist" => a
                .album_artist_name
                .to_lowercase()
                .cmp(&b.album_artist_name.to_lowercase()),
            "artist" => a
                .artist_name
                .to_lowercase()
                .cmp(&b.artist_name.to_lowercase()),
            "bpm" => a.bpm.unwrap_or(0).cmp(&b.bpm.unwrap_or(0)),
            "duration" => a.duration_ms.cmp(&b.duration_ms),
            "favorited" | "starred" => a
                .favorite
                .cmp(&b.favorite)
                .then_with(|| a.starred_at.cmp(&b.starred_at)),
            "genre" => a
                .genre
                .as_deref()
                .unwrap_or("")
                .to_lowercase()
                .cmp(&b.genre.as_deref().unwrap_or("").to_lowercase()),
            "playcount" => a.play_count.cmp(&b.play_count),
            "rating" => a.rating.unwrap_or(0).cmp(&b.rating.unwrap_or(0)),
            "recentlyadded" => a.created_at.cmp(&b.created_at),
            "recentlyplayed" => a
                .last_played_at
                .unwrap_or(0)
                .cmp(&b.last_played_at.unwrap_or(0)),
            "releasedate" | "releaseyear" | "year" => a.year.unwrap_or(0).cmp(&b.year.unwrap_or(0)),
            "random" => deterministic_hash(&a.id).cmp(&deterministic_hash(&b.id)),
            _ => a
                .sort_title
                .to_lowercase()
                .cmp(&b.sort_title.to_lowercase()),
        };
        if desc {
            ord.reverse()
        } else {
            ord
        }
    });
}

fn build_artists(
    store: &Store,
    library_id: &str,
    tracks: &[LocalTrack],
    album_artist: bool,
) -> Result<Vec<LocalArtist>, StoreError> {
    let ud_type = if album_artist {
        "albumArtist"
    } else {
        "artist"
    };
    let ud_map = load_user_data_map(store, library_id, ud_type)?;
    let mut agg: HashMap<String, ArtistAgg> = HashMap::new();
    for t in tracks {
        for artist_ref in track_all_artist_refs(t, album_artist) {
            let e = agg.entry(artist_ref.id).or_insert_with(|| ArtistAgg {
                name: artist_ref.name,
                albums: HashSet::new(),
                song_count: 0,
                duration_ms: 0,
                cover_id: None,
                play_count: 0,
                last_played_at: None,
            });
            e.albums.insert(t.album_id.clone());
            e.song_count += 1;
            e.duration_ms += t.duration_ms;
            if e.cover_id.is_none() {
                e.cover_id = t.cover_id.clone();
            }
            e.play_count += t.play_count;
            if let Some(lp) = t.last_played_at {
                e.last_played_at = Some(e.last_played_at.map_or(lp, |cur| cur.max(lp)));
            }
        }
    }
    let out = agg
        .into_iter()
        .map(|(id, a)| {
            let ud = ud_map.get(&id);
            LocalArtist {
                id,
                name: a.name,
                album_count: a.albums.len() as i64,
                song_count: a.song_count,
                duration_ms: a.duration_ms,
                cover_id: a.cover_id,
                favorite: ud.is_some_and(|u| u.favorite),
                starred_at: ud.and_then(|u| u.starred_at),
                rating: ud.and_then(|u| u.rating),
                rated_at: ud.and_then(|u| u.rated_at),
                play_count: ud.map_or(0, |u| u.play_count).max(a.play_count),
                last_played_at: ud.and_then(|u| u.last_played_at).or(a.last_played_at),
            }
        })
        .collect();
    Ok(out)
}

fn sort_artists(artists: &mut [LocalArtist], sort_by: Option<&str>, desc: bool) {
    let key = sort_by.unwrap_or("name").to_ascii_lowercase();
    artists.sort_by(|a, b| {
        let ord = match key.as_str() {
            "albumcount" | "album" => a.album_count.cmp(&b.album_count),
            "songcount" => a.song_count.cmp(&b.song_count),
            "duration" => a.duration_ms.cmp(&b.duration_ms),
            "favorited" | "starred" => a.favorite.cmp(&b.favorite),
            "playcount" => a.play_count.cmp(&b.play_count),
            "rating" => a.rating.unwrap_or(0).cmp(&b.rating.unwrap_or(0)),
            "random" => deterministic_hash(&a.id).cmp(&deterministic_hash(&b.id)),
            _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
        };
        if desc {
            ord.reverse()
        } else {
            ord
        }
    });
}

impl Store {
    pub fn local_albums(
        &self,
        library_id: &str,
        q: &LocalTrackPageParams,
    ) -> Result<PageResult<LocalAlbum>, StoreError> {
        let all_tracks = load_library_tracks(self, library_id)?;
        let matching_ids: HashSet<String> = all_tracks
            .iter()
            .filter(|t| track_matches_common(t, q))
            .map(|t| t.album_id.clone())
            .collect();
        let tracks: Vec<LocalTrack> = all_tracks
            .into_iter()
            .filter(|t| {
                (q.music_folder_ids.is_empty() || q.music_folder_ids.contains(&t.folder_id))
                    && matching_ids.contains(&t.album_id)
            })
            .collect();
        let mut albums = build_albums(self, library_id, &tracks)?;
        albums.retain(|a| {
            if q.favorite == Some(true) && !a.favorite {
                return false;
            }
            matches_term(q.search_term.as_deref(), &[&a.name, &a.album_artist_name])
        });
        sort_albums(
            &mut albums,
            q.sort_by.as_deref(),
            is_desc(q.sort_order.as_deref()),
        );
        Ok(paginate(albums, q.start_index, q.limit))
    }

    pub fn local_album_detail(
        &self,
        library_id: &str,
        album_id: &str,
    ) -> Result<Option<LocalAlbumDetail>, StoreError> {
        let mut songs: Vec<LocalTrack> = load_library_tracks(self, library_id)?
            .into_iter()
            .filter(|t| t.album_id == album_id)
            .collect();
        if songs.is_empty() {
            return Ok(None);
        }
        songs.sort_by(|a, b| {
            a.disc_number
                .cmp(&b.disc_number)
                .then_with(|| a.track_number.cmp(&b.track_number))
                .then_with(|| {
                    a.sort_title
                        .to_lowercase()
                        .cmp(&b.sort_title.to_lowercase())
                })
        });
        let Some(album) = build_albums(self, library_id, &songs)?.into_iter().next() else {
            return Ok(None);
        };
        Ok(Some(LocalAlbumDetail { album, songs }))
    }

    pub fn local_songs(
        &self,
        library_id: &str,
        q: &LocalTrackPageParams,
    ) -> Result<PageResult<LocalTrack>, StoreError> {
        let mut songs: Vec<LocalTrack> = load_library_tracks(self, library_id)?
            .into_iter()
            .filter(|t| {
                if q.favorite == Some(true) && !t.favorite {
                    return false;
                }
                track_matches_common(t, q)
                    && matches_term(
                        q.search_term.as_deref(),
                        &[
                            &t.title,
                            &t.album_name,
                            &t.artist_name,
                            &t.album_artist_name,
                        ],
                    )
            })
            .collect();
        sort_songs(
            &mut songs,
            q.sort_by.as_deref(),
            is_desc(q.sort_order.as_deref()),
        );
        Ok(paginate(songs, q.start_index, q.limit))
    }

    pub fn local_song_detail(
        &self,
        library_id: &str,
        song_id: &str,
    ) -> Result<Option<LocalTrack>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let sql = format!("{TRACK_SELECT_SQL} WHERE t.library_id = ?1 AND t.id = ?2");
        let track = self
            .connection
            .query_row(&sql, params![library_id, song_id], row_to_track)
            .optional()?;
        let Some(track) = track else {
            return Ok(None);
        };
        Ok(Some(track))
    }

    pub fn local_artists(
        &self,
        library_id: &str,
        q: &LocalTrackPageParams,
        album_artist: bool,
    ) -> Result<PageResult<LocalArtist>, StoreError> {
        let tracks: Vec<LocalTrack> = load_library_tracks(self, library_id)?
            .into_iter()
            .filter(|t| q.music_folder_ids.is_empty() || q.music_folder_ids.contains(&t.folder_id))
            .collect();
        let mut artists = build_artists(self, library_id, &tracks, album_artist)?;
        artists.retain(|a| {
            if q.favorite == Some(true) && !a.favorite {
                return false;
            }
            matches_term(q.search_term.as_deref(), &[&a.name])
        });
        sort_artists(
            &mut artists,
            q.sort_by.as_deref(),
            is_desc(q.sort_order.as_deref()),
        );
        Ok(paginate(artists, q.start_index, q.limit))
    }

    pub fn local_artist_detail(
        &self,
        library_id: &str,
        artist_id: &str,
    ) -> Result<Option<LocalArtistDetail>, StoreError> {
        let all_tracks = load_library_tracks(self, library_id)?;
        let artist_tracks: Vec<LocalTrack> = all_tracks
            .iter()
            .filter(|t| track_matches_artist_id(t, artist_id))
            .cloned()
            .collect();
        if artist_tracks.is_empty() {
            return Ok(None);
        }
        let artist = build_artists(self, library_id, &artist_tracks, true)?
            .into_iter()
            .find(|a| a.id == artist_id);
        let Some(artist) = artist else {
            return Ok(None);
        };
        let matching_album_ids: HashSet<String> =
            artist_tracks.iter().map(|t| t.album_id.clone()).collect();
        let album_tracks: Vec<LocalTrack> = all_tracks
            .into_iter()
            .filter(|t| matching_album_ids.contains(&t.album_id))
            .collect();
        let mut albums = build_albums(self, library_id, &album_tracks)?;
        sort_albums(&mut albums, Some("year"), true);
        Ok(Some(LocalArtistDetail { artist, albums }))
    }

    pub fn local_genres(
        &self,
        library_id: &str,
        q: &LocalTrackPageParams,
    ) -> Result<PageResult<LocalGenre>, StoreError> {
        let tracks = load_library_tracks(self, library_id)?;
        let mut map: BTreeMap<String, (String, HashSet<String>, i64)> = BTreeMap::new();
        for t in tracks {
            if !q.music_folder_ids.is_empty() && !q.music_folder_ids.contains(&t.folder_id) {
                continue;
            }
            for g in t.genres {
                let key = g.to_lowercase();
                let e = map
                    .entry(key)
                    .or_insert_with(|| (g.clone(), HashSet::new(), 0));
                e.1.insert(t.album_id.clone());
                e.2 += 1;
            }
        }
        let mut genres: Vec<LocalGenre> = map
            .into_values()
            .filter(|(name, _, _)| matches_term(q.search_term.as_deref(), &[name]))
            .map(|(name, albums, songs)| LocalGenre {
                id: name.clone(),
                name,
                album_count: albums.len() as i64,
                song_count: songs,
            })
            .collect();
        let desc = is_desc(q.sort_order.as_deref());
        let key = q.sort_by.as_deref().unwrap_or("name").to_ascii_lowercase();
        genres.sort_by(|a, b| {
            let ord = match key.as_str() {
                "albumcount" => a.album_count.cmp(&b.album_count),
                "songcount" => a.song_count.cmp(&b.song_count),
                _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
            };
            if desc {
                ord.reverse()
            } else {
                ord
            }
        });
        Ok(paginate(genres, q.start_index, q.limit))
    }

    pub fn local_folder_view(
        &self,
        library_id: &str,
        id: &str,
        search_term: Option<&str>,
    ) -> Result<LocalFolderView, StoreError> {
        let root_folders = self.list_local_library_folders(library_id)?;
        if id.is_empty() || id == "0" {
            return Ok(LocalFolderView {
                id: "0".into(),
                name: "Local".into(),
                parent_id: None,
                folders: root_folders
                    .into_iter()
                    .map(|f| LocalFolder {
                        id: f.id,
                        name: f.name,
                        parent_id: Some("0".into()),
                    })
                    .collect(),
                songs: Vec::new(),
            });
        }
        let (folder_id, rel_dir) = match id.split_once("::") {
            Some((fid, rel)) => (fid, rel.trim_matches('/')),
            None => (id, ""),
        };
        let root_name = root_folders
            .iter()
            .find(|f| f.id == folder_id)
            .map(|f| f.name.clone())
            .unwrap_or_else(|| "Folder".into());
        let tracks: Vec<LocalTrack> = load_library_tracks(self, library_id)?
            .into_iter()
            .filter(|t| t.folder_id == folder_id)
            .collect();
        let prefix = if rel_dir.is_empty() {
            String::new()
        } else {
            format!("{rel_dir}/")
        };
        let mut child_dirs = BTreeMap::new();
        let mut songs = Vec::new();
        for t in tracks {
            let td = t.rel_dir.trim_matches('/');
            if td == rel_dir {
                if matches_term(search_term, &[&t.title, &t.file_name, &t.artist_name]) {
                    songs.push(t);
                }
            } else if let Some(rest) = td.strip_prefix(&prefix) {
                if let Some(child_seg) = rest.split('/').next().filter(|s| !s.is_empty()) {
                    let child_rel = if rel_dir.is_empty() {
                        child_seg.to_string()
                    } else {
                        format!("{rel_dir}/{child_seg}")
                    };
                    let child_id = format!("{folder_id}::{child_rel}");
                    child_dirs.entry(child_id).or_insert_with(|| LocalFolder {
                        id: format!("{folder_id}::{child_rel}"),
                        name: child_seg.to_string(),
                        parent_id: Some(id.to_string()),
                    });
                }
            }
        }
        let parent_id = if rel_dir.is_empty() {
            Some("0".into())
        } else {
            match rel_dir.rsplit_once('/') {
                Some((parent_rel, _)) => Some(format!("{folder_id}::{parent_rel}")),
                None => Some(folder_id.to_string()),
            }
        };
        let name = rel_dir
            .rsplit('/')
            .next()
            .filter(|s| !s.is_empty())
            .map(String::from)
            .unwrap_or(root_name);
        sort_songs(&mut songs, Some("album"), false);
        Ok(LocalFolderView {
            id: id.to_string(),
            name,
            parent_id,
            folders: child_dirs.into_values().collect(),
            songs,
        })
    }

    pub fn local_search(
        &self,
        library_id: &str,
        query: &str,
        album_limit: usize,
        artist_limit: usize,
        song_limit: usize,
    ) -> Result<LocalSearchResult, StoreError> {
        let albums = self
            .local_albums(
                library_id,
                &LocalTrackPageParams {
                    search_term: Some(query.to_string()),
                    limit: Some(album_limit),
                    ..Default::default()
                },
            )?
            .items;
        let album_artists = self
            .local_artists(
                library_id,
                &LocalTrackPageParams {
                    search_term: Some(query.to_string()),
                    limit: Some(artist_limit),
                    ..Default::default()
                },
                true,
            )?
            .items;
        let songs = self
            .local_songs(
                library_id,
                &LocalTrackPageParams {
                    search_term: Some(query.to_string()),
                    limit: Some(song_limit),
                    ..Default::default()
                },
            )?
            .items;
        Ok(LocalSearchResult {
            albums,
            album_artists,
            songs,
        })
    }

    pub fn local_similar_songs(
        &self,
        library_id: &str,
        song_id: &str,
        limit: usize,
    ) -> Result<Vec<LocalTrack>, StoreError> {
        let tracks = load_library_tracks(self, library_id)?;
        let Some(target) = tracks.iter().find(|t| t.id == song_id).cloned() else {
            return Ok(Vec::new());
        };
        let target_genres: HashSet<String> =
            target.genres.iter().map(|g| g.to_lowercase()).collect();
        let target_artist_ids: HashSet<String> = track_all_artist_refs(&target, false)
            .into_iter()
            .map(|r| r.id)
            .collect();
        let mut candidates: Vec<(u8, LocalTrack)> = tracks
            .into_iter()
            .filter(|t| t.id != song_id)
            .map(|t| {
                let same_genre = t
                    .genres
                    .iter()
                    .any(|g| target_genres.contains(&g.to_lowercase()));
                let same_artist = track_all_artist_refs(&t, false)
                    .iter()
                    .any(|r| target_artist_ids.contains(&r.id));
                let rank = if same_artist && same_genre {
                    0
                } else if same_genre {
                    1
                } else if same_artist {
                    2
                } else {
                    3
                };
                (rank, t)
            })
            .collect();
        candidates
            .sort_by(|(ra, a), (rb, b)| ra.cmp(rb).then_with(|| b.play_count.cmp(&a.play_count)));
        Ok(candidates.into_iter().take(limit).map(|(_, t)| t).collect())
    }

    pub fn local_top_songs(
        &self,
        library_id: &str,
        artist_name: &str,
        artist_id: Option<&str>,
        limit: usize,
    ) -> Result<Vec<LocalTrack>, StoreError> {
        let needle = artist_name.trim().to_lowercase();
        let mut songs: Vec<LocalTrack> = load_library_tracks(self, library_id)?
            .into_iter()
            .filter(|t| {
                if let Some(id) = artist_id {
                    return track_matches_artist_id(t, id);
                }
                t.artist_name.to_lowercase() == needle
                    || t.album_artist_name.to_lowercase() == needle
                    || track_all_artist_refs(t, true)
                        .iter()
                        .any(|r| r.name.to_lowercase() == needle)
            })
            .collect();
        songs.sort_by(|a, b| {
            b.play_count
                .cmp(&a.play_count)
                .then_with(|| b.rating.unwrap_or(0).cmp(&a.rating.unwrap_or(0)))
                .then_with(|| {
                    a.sort_title
                        .to_lowercase()
                        .cmp(&b.sort_title.to_lowercase())
                })
        });
        songs.truncate(limit);
        Ok(songs)
    }
}
