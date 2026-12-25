mod artists;
mod catalog;
mod model;
mod playlists;
mod user_data;

pub use artists::{local_artist_id, split_artist_names, track_all_artist_refs, track_artist_refs};
pub use model::*;

use crate::{Store, StoreError};
use rusqlite::{params, OptionalExtension};
use std::collections::HashSet;

pub(crate) const TRACK_SELECT_SQL: &str = "
    SELECT
        t.id, t.library_id, t.folder_id, t.path, t.rel_dir, t.file_name,
        t.mtime_ms, t.size_bytes, t.title, t.sort_title, t.album_id, t.album_name,
        t.album_sort_name, t.artist_id, t.artist_name, t.album_artist_id,
        t.album_artist_name, t.genre, t.genres_json, t.year, t.release_date,
        t.track_number, t.disc_number, t.disc_subtitle, t.duration_ms, t.bit_rate,
        t.sample_rate, t.bit_depth, t.channels, t.codec, t.container, t.bpm,
        t.comment, t.compilation, t.rg_track_gain, t.rg_track_peak, t.rg_album_gain,
        t.rg_album_peak, t.lyrics, t.cover_id, t.created_at, t.updated_at,
        COALESCE(u.favorite, 0), u.starred_at, u.rating, u.rated_at,
        COALESCE(u.play_count, 0), u.last_played_at
    FROM local_tracks t
    LEFT JOIN local_user_data u
        ON u.library_id = t.library_id AND u.item_type = 'song' AND u.item_id = t.id
";

pub(crate) fn row_to_track(row: &rusqlite::Row<'_>) -> rusqlite::Result<LocalTrack> {
    let genres_json: String = row.get(18)?;
    let genres: Vec<String> = serde_json::from_str(&genres_json).unwrap_or_default();
    let library_id: String = row.get(1)?;
    let artist_name: String = row.get(14)?;
    let album_artist_name: String = row.get(16)?;
    let artists = track_artist_refs(&library_id, &artist_name);
    let album_artists = track_artist_refs(&library_id, &album_artist_name);
    Ok(LocalTrack {
        id: row.get(0)?,
        library_id,
        folder_id: row.get(2)?,
        path: row.get(3)?,
        rel_dir: row.get(4)?,
        file_name: row.get(5)?,
        mtime_ms: row.get(6)?,
        size_bytes: row.get(7)?,
        title: row.get(8)?,
        sort_title: row.get(9)?,
        album_id: row.get(10)?,
        album_name: row.get(11)?,
        album_sort_name: row.get(12)?,
        artist_id: row.get(13)?,
        artist_name,
        album_artist_id: row.get(15)?,
        album_artist_name,
        artists,
        album_artists,
        genre: row.get(17)?,
        genres,
        year: row.get(19)?,
        release_date: row.get(20)?,
        track_number: row.get(21)?,
        disc_number: row.get(22)?,
        disc_subtitle: row.get(23)?,
        duration_ms: row.get(24)?,
        bit_rate: row.get(25)?,
        sample_rate: row.get(26)?,
        bit_depth: row.get(27)?,
        channels: row.get(28)?,
        codec: row.get(29)?,
        container: row.get(30)?,
        bpm: row.get(31)?,
        comment: row.get(32)?,
        compilation: row.get::<_, i64>(33)? != 0,
        rg_track_gain: row.get(34)?,
        rg_track_peak: row.get(35)?,
        rg_album_gain: row.get(36)?,
        rg_album_peak: row.get(37)?,
        lyrics: row.get(38)?,
        cover_id: row.get(39)?,
        created_at: row.get(40)?,
        updated_at: row.get(41)?,
        favorite: row.get::<_, i64>(42)? != 0,
        starred_at: row.get(43)?,
        rating: row.get(44)?,
        rated_at: row.get(45)?,
        play_count: row.get(46)?,
        last_played_at: row.get(47)?,
    })
}

pub(crate) fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub(crate) fn check_non_empty(value: &str, message: &'static str) -> Result<(), StoreError> {
    if value.trim().is_empty() {
        return Err(StoreError::InvalidInput(message));
    }
    Ok(())
}

impl Store {
    pub fn register_local_library(
        &mut self,
        library_id: &str,
        name: &str,
        folders: &[LocalLibraryFolder],
    ) -> Result<bool, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        check_non_empty(name, "library name is required")?;
        let existing_name: Option<String> = self
            .connection
            .query_row(
                "SELECT name FROM local_libraries WHERE id = ?1",
                params![library_id],
                |r| r.get(0),
            )
            .optional()?;
        if existing_name.as_deref() == Some(name) {
            let existing_folders = self.list_local_library_folders(library_id)?;
            let mut next_sorted: Vec<_> = folders.iter().collect();
            let mut prev_sorted: Vec<_> = existing_folders.iter().collect();
            next_sorted.sort_by(|a, b| a.id.cmp(&b.id));
            prev_sorted.sort_by(|a, b| a.id.cmp(&b.id));
            if next_sorted == prev_sorted {
                return Ok(false);
            }
        }
        let now = now_millis();
        let tx = self.connection.transaction()?;
        tx.execute(
            "INSERT INTO local_libraries (id, name, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?3)
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at",
            params![library_id, name, now],
        )?;
        let keep_ids: HashSet<&str> = folders.iter().map(|f| f.id.as_str()).collect();
        tx.execute(
            "DELETE FROM local_folders WHERE library_id = ?1",
            params![library_id],
        )?;
        for folder in folders {
            tx.execute(
                "INSERT INTO local_folders (id, library_id, path, name)
                 VALUES (?1, ?2, ?3, ?4)",
                params![folder.id, library_id, folder.path, folder.name],
            )?;
        }
        // Remove tracks belonging to folders no longer registered on this library.
        let mut stale_ids = Vec::new();
        {
            let mut stmt =
                tx.prepare("SELECT DISTINCT folder_id FROM local_tracks WHERE library_id = ?1")?;
            let rows = stmt.query_map(params![library_id], |row| row.get::<_, String>(0))?;
            for row in rows {
                let fid = row?;
                if !keep_ids.contains(fid.as_str()) {
                    stale_ids.push(fid);
                }
            }
        }
        for fid in stale_ids {
            tx.execute(
                "DELETE FROM local_tracks WHERE library_id = ?1 AND folder_id = ?2",
                params![library_id, fid],
            )?;
            tx.execute(
                "DELETE FROM local_dir_cache WHERE library_id = ?1 AND folder_id = ?2",
                params![library_id, fid],
            )?;
        }
        tx.execute(
            "DELETE FROM local_covers WHERE cover_id NOT IN (
                 SELECT DISTINCT cover_id FROM local_tracks WHERE cover_id IS NOT NULL
             )",
            [],
        )?;
        tx.commit()?;
        Ok(true)
    }

    pub fn delete_local_library(&mut self, library_id: &str) -> Result<(), StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let tx = self.connection.transaction()?;
        tx.execute(
            "DELETE FROM local_user_data WHERE library_id = ?1",
            params![library_id],
        )?;
        tx.execute(
            "DELETE FROM local_libraries WHERE id = ?1",
            params![library_id],
        )?;
        tx.execute(
            "DELETE FROM local_covers WHERE cover_id NOT IN (
                 SELECT DISTINCT cover_id FROM local_tracks WHERE cover_id IS NOT NULL
             )",
            [],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn list_local_library_folders(
        &self,
        library_id: &str,
    ) -> Result<Vec<LocalLibraryFolder>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let mut stmt = self.connection.prepare(
            "SELECT id, path, name FROM local_folders WHERE library_id = ?1 ORDER BY name COLLATE NOCASE ASC",
        )?;
        let rows = stmt.query_map(params![library_id], |row| {
            Ok(LocalLibraryFolder {
                id: row.get(0)?,
                path: row.get(1)?,
                name: row.get(2)?,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn local_track_fingerprints(
        &self,
        library_id: &str,
    ) -> Result<Vec<LocalTrackFingerprint>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let mut stmt = self.connection.prepare(
            "SELECT id, path, mtime_ms, size_bytes FROM local_tracks WHERE library_id = ?1",
        )?;
        let rows = stmt.query_map(params![library_id], |row| {
            Ok(LocalTrackFingerprint {
                id: row.get(0)?,
                path: row.get(1)?,
                mtime_ms: row.get(2)?,
                size_bytes: row.get(3)?,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn upsert_local_tracks_and_covers(
        &mut self,
        tracks: &[LocalTrack],
        covers: &[LocalCover],
    ) -> Result<(), StoreError> {
        if tracks.is_empty() && covers.is_empty() {
            return Ok(());
        }
        let tx = self.connection.transaction()?;
        {
            let mut cover_stmt = tx.prepare_cached(
                "INSERT OR IGNORE INTO local_covers (cover_id, mime_type, data)
                 VALUES (?1, ?2, ?3)",
            )?;
            for cover in covers {
                cover_stmt.execute(params![cover.cover_id, cover.mime_type, cover.data])?;
            }
        }
        {
            let mut track_stmt = tx.prepare_cached(
                "INSERT INTO local_tracks (
                    id, library_id, folder_id, path, rel_dir, file_name,
                    mtime_ms, size_bytes, title, sort_title, album_id, album_name,
                    album_sort_name, artist_id, artist_name, album_artist_id,
                    album_artist_name, genre, genres_json, year, release_date,
                    track_number, disc_number, disc_subtitle, duration_ms, bit_rate,
                    sample_rate, bit_depth, channels, codec, container, bpm,
                    comment, compilation, rg_track_gain, rg_track_peak, rg_album_gain,
                    rg_album_peak, lyrics, cover_id, created_at, updated_at
                ) VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6,
                    ?7, ?8, ?9, ?10, ?11, ?12,
                    ?13, ?14, ?15, ?16,
                    ?17, ?18, ?19, ?20, ?21,
                    ?22, ?23, ?24, ?25, ?26,
                    ?27, ?28, ?29, ?30, ?31, ?32,
                    ?33, ?34, ?35, ?36, ?37,
                    ?38, ?39, ?40, ?41, ?42
                )
                ON CONFLICT(id) DO UPDATE SET
                    folder_id = excluded.folder_id,
                    path = excluded.path,
                    rel_dir = excluded.rel_dir,
                    file_name = excluded.file_name,
                    mtime_ms = excluded.mtime_ms,
                    size_bytes = excluded.size_bytes,
                    title = excluded.title,
                    sort_title = excluded.sort_title,
                    album_id = excluded.album_id,
                    album_name = excluded.album_name,
                    album_sort_name = excluded.album_sort_name,
                    artist_id = excluded.artist_id,
                    artist_name = excluded.artist_name,
                    album_artist_id = excluded.album_artist_id,
                    album_artist_name = excluded.album_artist_name,
                    genre = excluded.genre,
                    genres_json = excluded.genres_json,
                    year = excluded.year,
                    release_date = excluded.release_date,
                    track_number = excluded.track_number,
                    disc_number = excluded.disc_number,
                    disc_subtitle = excluded.disc_subtitle,
                    duration_ms = excluded.duration_ms,
                    bit_rate = excluded.bit_rate,
                    sample_rate = excluded.sample_rate,
                    bit_depth = excluded.bit_depth,
                    channels = excluded.channels,
                    codec = excluded.codec,
                    container = excluded.container,
                    bpm = excluded.bpm,
                    comment = excluded.comment,
                    compilation = excluded.compilation,
                    rg_track_gain = excluded.rg_track_gain,
                    rg_track_peak = excluded.rg_track_peak,
                    rg_album_gain = excluded.rg_album_gain,
                    rg_album_peak = excluded.rg_album_peak,
                    lyrics = excluded.lyrics,
                    cover_id = excluded.cover_id,
                    updated_at = excluded.updated_at",
            )?;
            for t in tracks {
                let genres_json = serde_json::to_string(&t.genres)?;
                track_stmt.execute(params![
                    t.id,
                    t.library_id,
                    t.folder_id,
                    t.path,
                    t.rel_dir,
                    t.file_name,
                    t.mtime_ms,
                    t.size_bytes,
                    t.title,
                    t.sort_title,
                    t.album_id,
                    t.album_name,
                    t.album_sort_name,
                    t.artist_id,
                    t.artist_name,
                    t.album_artist_id,
                    t.album_artist_name,
                    t.genre,
                    genres_json,
                    t.year,
                    t.release_date,
                    t.track_number,
                    t.disc_number,
                    t.disc_subtitle,
                    t.duration_ms,
                    t.bit_rate,
                    t.sample_rate,
                    t.bit_depth,
                    t.channels,
                    t.codec,
                    t.container,
                    t.bpm,
                    t.comment,
                    i64::from(t.compilation),
                    t.rg_track_gain,
                    t.rg_track_peak,
                    t.rg_album_gain,
                    t.rg_album_peak,
                    t.lyrics,
                    t.cover_id,
                    t.created_at,
                    t.updated_at
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn prune_local_tracks(
        &mut self,
        library_id: &str,
        keep_ids: &HashSet<String>,
    ) -> Result<usize, StoreError> {
        Ok(self
            .prune_local_tracks_returning_ids(library_id, keep_ids)?
            .len())
    }

    pub fn prune_local_tracks_returning_ids(
        &mut self,
        library_id: &str,
        keep_ids: &HashSet<String>,
    ) -> Result<Vec<String>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let tx = self.connection.transaction()?;
        let mut stale = Vec::new();
        {
            let mut stmt = tx.prepare("SELECT id FROM local_tracks WHERE library_id = ?1")?;
            let rows = stmt.query_map(params![library_id], |row| row.get::<_, String>(0))?;
            for row in rows {
                let id = row?;
                if !keep_ids.contains(&id) {
                    stale.push(id);
                }
            }
        }
        for id in &stale {
            tx.execute("DELETE FROM local_tracks WHERE id = ?1", params![id])?;
            tx.execute(
                "DELETE FROM local_playlist_tracks WHERE track_id = ?1",
                params![id],
            )?;
        }
        if !stale.is_empty() {
            tx.execute(
                "DELETE FROM local_covers WHERE cover_id NOT IN (
                     SELECT DISTINCT cover_id FROM local_tracks WHERE cover_id IS NOT NULL
                 )",
                [],
            )?;
        }
        tx.commit()?;
        Ok(stale)
    }

    pub fn prune_orphaned_local_covers(&mut self) -> Result<usize, StoreError> {
        Ok(self.connection.execute(
            "DELETE FROM local_covers WHERE cover_id NOT IN (
                 SELECT DISTINCT cover_id FROM local_tracks WHERE cover_id IS NOT NULL
             )",
            [],
        )?)
    }

    pub fn local_dir_cache_list(
        &self,
        library_id: &str,
    ) -> Result<Vec<LocalDirCacheEntry>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let mut stmt = self.connection.prepare(
            "SELECT folder_id, dir_path, mtime_ms, file_count, scanned_at
             FROM local_dir_cache WHERE library_id = ?1",
        )?;
        let rows = stmt.query_map(params![library_id], |row| {
            Ok(LocalDirCacheEntry {
                folder_id: row.get(0)?,
                dir_path: row.get(1)?,
                mtime_ms: row.get(2)?,
                file_count: row.get(3)?,
                scanned_at: row.get(4)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(StoreError::from)
    }

    pub fn replace_local_dir_cache(
        &mut self,
        library_id: &str,
        entries: &[LocalDirCacheEntry],
    ) -> Result<(), StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let tx = self.connection.transaction()?;
        tx.execute(
            "DELETE FROM local_dir_cache WHERE library_id = ?1",
            params![library_id],
        )?;
        {
            let mut stmt = tx.prepare_cached(
                "INSERT INTO local_dir_cache (
                    library_id, folder_id, dir_path, mtime_ms, file_count, scanned_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            )?;
            for entry in entries {
                stmt.execute(params![
                    library_id,
                    entry.folder_id,
                    entry.dir_path,
                    entry.mtime_ms,
                    entry.file_count,
                    entry.scanned_at,
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn local_cover(&self, cover_id: &str) -> Result<Option<(String, Vec<u8>)>, StoreError> {
        if cover_id.is_empty() {
            return Ok(None);
        }
        self.connection
            .query_row(
                "SELECT mime_type, data FROM local_covers WHERE cover_id = ?1",
                params![cover_id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?)),
            )
            .optional()
            .map_err(StoreError::from)
    }

    /// Backfills genres for a local track strictly when both `genre` and `genres_json` are empty.
    /// Never overwrites user-supplied tags and never modifies audio files on disk.
    pub fn backfill_local_track_genres(
        &mut self,
        library_id: &str,
        track_id: &str,
        genres: &[String],
    ) -> Result<bool, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        check_non_empty(track_id, "track_id is required")?;
        let clean: Vec<String> = genres
            .iter()
            .map(|g| g.trim().to_string())
            .filter(|g| !g.is_empty())
            .collect();
        if clean.is_empty() {
            return Ok(false);
        }
        let primary = clean[0].clone();
        let genres_json = serde_json::to_string(&clean).unwrap_or_else(|_| "[]".into());
        let updated = self.connection.execute(
            "UPDATE local_tracks
             SET genre = ?3, genres_json = ?4, updated_at = ?5
             WHERE library_id = ?1 AND id = ?2
               AND TRIM(COALESCE(genre, '')) = ''
               AND TRIM(COALESCE(genres_json, '[]')) IN ('', '[]')",
            params![library_id, track_id, primary, genres_json, now_millis()],
        )?;
        Ok(updated > 0)
    }

    /// Backfills genres in batch inside a single SQLite transaction, strictly when both
    /// `genre` and `genres_json` are empty. Never overwrites existing tags or modifies audio files.
    pub fn backfill_local_track_genres_batch(
        &mut self,
        library_id: &str,
        items: &[(String, Vec<String>)],
    ) -> Result<usize, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        if items.is_empty() {
            return Ok(0);
        }
        let now = now_millis();
        let tx = self.connection.transaction()?;
        let mut total_updated = 0usize;
        {
            let mut stmt = tx.prepare(
                "UPDATE local_tracks
                 SET genre = ?3, genres_json = ?4, updated_at = ?5
                 WHERE library_id = ?1 AND id = ?2
                   AND TRIM(COALESCE(genre, '')) = ''
                   AND TRIM(COALESCE(genres_json, '[]')) IN ('', '[]')",
            )?;
            for (track_id, genres) in items {
                let tid = track_id.trim();
                if tid.is_empty() {
                    continue;
                }
                let clean: Vec<String> = genres
                    .iter()
                    .map(|g| g.trim().to_string())
                    .filter(|g| !g.is_empty())
                    .collect();
                if clean.is_empty() {
                    continue;
                }
                let primary = &clean[0];
                let genres_json = serde_json::to_string(&clean).unwrap_or_else(|_| "[]".into());
                let updated = stmt.execute(params![library_id, tid, primary, genres_json, now])?;
                total_updated += updated;
            }
        }
        tx.commit()?;
        Ok(total_updated)
    }
}

#[cfg(test)]
mod tests;
