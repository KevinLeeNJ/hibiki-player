use super::model::*;
use super::{check_non_empty, now_millis, row_to_track, TRACK_SELECT_SQL};
use crate::{Store, StoreError};
use rusqlite::{params, OptionalExtension};

fn load_playlist_songs_inner(
    store: &Store,
    library_id: &str,
    playlist_id: &str,
) -> Result<Vec<LocalTrack>, StoreError> {
    let sql = format!(
        "{TRACK_SELECT_SQL}
         INNER JOIN local_playlist_tracks pt ON pt.track_id = t.id
         WHERE t.library_id = ?1 AND pt.playlist_id = ?2
         ORDER BY pt.position ASC"
    );
    let mut stmt = store.connection.prepare(&sql)?;
    let rows = stmt.query_map(params![library_id, playlist_id], row_to_track)?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

fn summarize_playlist(
    id: String,
    name: String,
    comment: Option<String>,
    public: bool,
    created_at: i64,
    updated_at: i64,
    songs: &[LocalTrack],
) -> LocalPlaylist {
    let duration_ms: i64 = songs.iter().map(|s| s.duration_ms).sum();
    let size_bytes: i64 = songs.iter().map(|s| s.size_bytes).sum();
    let cover_id = songs.iter().find_map(|s| s.cover_id.clone());
    LocalPlaylist {
        id,
        name,
        comment,
        public,
        song_count: songs.len() as i64,
        duration_ms,
        size_bytes,
        cover_id,
        created_at,
        updated_at,
    }
}

fn reindex_playlist(
    tx: &rusqlite::Transaction<'_>,
    playlist_id: &str,
    track_ids: &[String],
) -> Result<(), StoreError> {
    tx.execute(
        "DELETE FROM local_playlist_tracks WHERE playlist_id = ?1",
        params![playlist_id],
    )?;
    let mut stmt = tx.prepare_cached(
        "INSERT INTO local_playlist_tracks (playlist_id, position, track_id) VALUES (?1, ?2, ?3)",
    )?;
    for (idx, track_id) in track_ids.iter().enumerate() {
        stmt.execute(params![playlist_id, idx as i64, track_id])?;
    }
    Ok(())
}

fn current_playlist_track_ids(store: &Store, playlist_id: &str) -> Result<Vec<String>, StoreError> {
    let mut stmt = store.connection.prepare(
        "SELECT track_id FROM local_playlist_tracks WHERE playlist_id = ?1 ORDER BY position ASC",
    )?;
    let rows = stmt.query_map(params![playlist_id], |row| row.get::<_, String>(0))?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

impl Store {
    pub fn local_playlists(&self, library_id: &str) -> Result<Vec<LocalPlaylist>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let mut stmt = self.connection.prepare(
            "SELECT id, name, comment, public, created_at, updated_at
             FROM local_playlists WHERE library_id = ?1 ORDER BY name COLLATE NOCASE ASC",
        )?;
        let rows = stmt.query_map(params![library_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, i64>(3)? != 0,
                row.get::<_, i64>(4)?,
                row.get::<_, i64>(5)?,
            ))
        })?;
        let mut out = Vec::new();
        for row in rows {
            let (id, name, comment, public, created_at, updated_at) = row?;
            let songs = load_playlist_songs_inner(self, library_id, &id)?;
            out.push(summarize_playlist(
                id, name, comment, public, created_at, updated_at, &songs,
            ));
        }
        Ok(out)
    }

    pub fn local_playlist_detail(
        &self,
        library_id: &str,
        playlist_id: &str,
    ) -> Result<Option<LocalPlaylistDetail>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let row = self
            .connection
            .query_row(
                "SELECT id, name, comment, public, created_at, updated_at
                 FROM local_playlists WHERE library_id = ?1 AND id = ?2",
                params![library_id, playlist_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, Option<String>>(2)?,
                        row.get::<_, i64>(3)? != 0,
                        row.get::<_, i64>(4)?,
                        row.get::<_, i64>(5)?,
                    ))
                },
            )
            .optional()?;
        let Some((id, name, comment, public, created_at, updated_at)) = row else {
            return Ok(None);
        };
        let songs = load_playlist_songs_inner(self, library_id, &id)?;
        let playlist =
            summarize_playlist(id, name, comment, public, created_at, updated_at, &songs);
        Ok(Some(LocalPlaylistDetail { playlist, songs }))
    }

    pub fn create_local_playlist(
        &mut self,
        library_id: &str,
        id: &str,
        name: &str,
        comment: Option<&str>,
        public: bool,
        song_ids: &[String],
    ) -> Result<(), StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        check_non_empty(id, "playlist id is required")?;
        check_non_empty(name, "playlist name is required")?;
        let now = now_millis();
        let tx = self.connection.transaction()?;
        tx.execute(
            "INSERT INTO local_playlists (id, library_id, name, comment, public, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
            params![id, library_id, name, comment, i64::from(public), now],
        )?;
        reindex_playlist(&tx, id, song_ids)?;
        tx.commit()?;
        Ok(())
    }

    pub fn update_local_playlist(
        &mut self,
        library_id: &str,
        id: &str,
        name: Option<&str>,
        comment: Option<&str>,
        public: Option<bool>,
    ) -> Result<bool, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let now = now_millis();
        let changed = self.connection.execute(
            "UPDATE local_playlists
             SET name = COALESCE(?3, name),
                 comment = COALESCE(?4, comment),
                 public = COALESCE(?5, public),
                 updated_at = ?6
             WHERE library_id = ?1 AND id = ?2",
            params![library_id, id, name, comment, public.map(i64::from), now],
        )?;
        Ok(changed > 0)
    }

    pub fn delete_local_playlist(
        &mut self,
        library_id: &str,
        id: &str,
    ) -> Result<bool, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let changed = self.connection.execute(
            "DELETE FROM local_playlists WHERE library_id = ?1 AND id = ?2",
            params![library_id, id],
        )?;
        Ok(changed > 0)
    }

    pub fn add_to_local_playlist(
        &mut self,
        library_id: &str,
        playlist_id: &str,
        song_ids: &[String],
    ) -> Result<(), StoreError> {
        if song_ids.is_empty() {
            return Ok(());
        }
        let mut ids = current_playlist_track_ids(self, playlist_id)?;
        ids.extend(song_ids.iter().cloned());
        self.set_local_playlist_songs(library_id, playlist_id, &ids)
    }

    pub fn remove_from_local_playlist(
        &mut self,
        library_id: &str,
        playlist_id: &str,
        indices: &[usize],
        song_ids: &[String],
    ) -> Result<(), StoreError> {
        let mut ids = current_playlist_track_ids(self, playlist_id)?;
        if !indices.is_empty() {
            let remove_set: std::collections::HashSet<usize> = indices.iter().copied().collect();
            ids = ids
                .into_iter()
                .enumerate()
                .filter(|(idx, _)| !remove_set.contains(idx))
                .map(|(_, id)| id)
                .collect();
        } else if !song_ids.is_empty() {
            let remove_set: std::collections::HashSet<&str> =
                song_ids.iter().map(String::as_str).collect();
            ids.retain(|id| !remove_set.contains(id.as_str()));
        }
        self.set_local_playlist_songs(library_id, playlist_id, &ids)
    }

    pub fn move_local_playlist_item(
        &mut self,
        library_id: &str,
        playlist_id: &str,
        from_index: usize,
        to_index: usize,
    ) -> Result<(), StoreError> {
        let mut ids = current_playlist_track_ids(self, playlist_id)?;
        if from_index >= ids.len() {
            return Ok(());
        }
        let item = ids.remove(from_index);
        let dest = to_index.min(ids.len());
        ids.insert(dest, item);
        self.set_local_playlist_songs(library_id, playlist_id, &ids)
    }

    pub fn set_local_playlist_songs(
        &mut self,
        library_id: &str,
        playlist_id: &str,
        song_ids: &[String],
    ) -> Result<(), StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let now = now_millis();
        let tx = self.connection.transaction()?;
        reindex_playlist(&tx, playlist_id, song_ids)?;
        tx.execute(
            "UPDATE local_playlists SET updated_at = ?3 WHERE library_id = ?1 AND id = ?2",
            params![library_id, playlist_id, now],
        )?;
        tx.commit()?;
        Ok(())
    }
}
