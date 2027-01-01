use crate::local_library::{check_non_empty, LocalArtistRef, LocalTrack};
use crate::{Store, StoreError};
use rusqlite::params;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteTrackRecord {
    pub library_id: String,
    pub id: String,
    pub title: String,
    pub artist_id: String,
    pub artist_name: String,
    pub album_id: String,
    pub album_name: String,
    pub genres: Vec<String>,
    pub duration_ms: i64,
    pub bpm: Option<i64>,
    pub favorite: bool,
    pub rating: Option<i64>,
    pub play_count: i64,
    pub last_played_at: Option<i64>,
    pub fingerprint: String,
    pub updated_at: i64,
}

impl RemoteTrackRecord {
    /// Maps a cloud/remote track into `LocalTrack` so recommendation scoring and
    /// genre aggregation work identically across local and remote libraries.
    pub fn into_local_track(self) -> LocalTrack {
        let artists = if self.artist_id.is_empty() && self.artist_name.is_empty() {
            Vec::new()
        } else {
            vec![LocalArtistRef {
                id: self.artist_id.clone(),
                name: self.artist_name.clone(),
            }]
        };
        let primary_genre = self.genres.first().cloned();
        let cover_id = (!self.album_id.is_empty()).then(|| self.album_id.clone());
        LocalTrack {
            id: self.id,
            library_id: self.library_id,
            folder_id: String::new(),
            path: String::new(),
            rel_dir: String::new(),
            file_name: String::new(),
            mtime_ms: self.updated_at,
            size_bytes: 0,
            sort_title: self.title.clone(),
            title: self.title,
            album_id: self.album_id,
            album_sort_name: self.album_name.clone(),
            album_name: self.album_name,
            artist_id: self.artist_id.clone(),
            artist_name: self.artist_name.clone(),
            album_artist_id: self.artist_id,
            album_artist_name: self.artist_name,
            album_artists: artists.clone(),
            artists,
            genre: primary_genre,
            genres: self.genres,
            year: None,
            release_date: None,
            track_number: 0,
            disc_number: 0,
            disc_subtitle: None,
            duration_ms: self.duration_ms,
            bit_rate: 0,
            sample_rate: None,
            bit_depth: None,
            channels: None,
            codec: None,
            container: None,
            bpm: self.bpm,
            comment: None,
            compilation: false,
            rg_track_gain: None,
            rg_track_peak: None,
            rg_album_gain: None,
            rg_album_peak: None,
            lyrics: None,
            cover_id,
            created_at: self.updated_at,
            updated_at: self.updated_at,
            favorite: self.favorite,
            starred_at: None,
            rating: self.rating,
            rated_at: None,
            play_count: self.play_count,
            last_played_at: self.last_played_at,
        }
    }
}

fn row_to_remote_track(row: &rusqlite::Row<'_>) -> Result<RemoteTrackRecord, StoreError> {
    let genres_json: String = row.get(7)?;
    let genres: Vec<String> = serde_json::from_str(&genres_json)?;
    Ok(RemoteTrackRecord {
        library_id: row.get(0)?,
        id: row.get(1)?,
        title: row.get(2)?,
        artist_id: row.get(3)?,
        artist_name: row.get(4)?,
        album_id: row.get(5)?,
        album_name: row.get(6)?,
        genres,
        duration_ms: row.get(8)?,
        bpm: row.get(9)?,
        favorite: row.get::<_, i64>(10)? != 0,
        rating: row.get(11)?,
        play_count: row.get(12)?,
        last_played_at: row.get(13)?,
        fingerprint: row.get(14)?,
        updated_at: row.get(15)?,
    })
}

impl Store {
    pub fn upsert_remote_tracks(
        &mut self,
        records: &[RemoteTrackRecord],
    ) -> Result<(), StoreError> {
        if records.is_empty() {
            return Ok(());
        }
        let tx = self.connection.transaction()?;
        {
            let mut stmt = tx.prepare_cached(
                "INSERT INTO remote_tracks (
                    library_id, id, title, artist_id, artist_name, album_id, album_name,
                    genres_json, duration_ms, bpm, favorite, rating, play_count,
                    last_played_at, fingerprint, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
                 ON CONFLICT(library_id, id) DO UPDATE SET
                    title = excluded.title,
                    artist_id = excluded.artist_id,
                    artist_name = excluded.artist_name,
                    album_id = excluded.album_id,
                    album_name = excluded.album_name,
                    genres_json = excluded.genres_json,
                    duration_ms = excluded.duration_ms,
                    bpm = excluded.bpm,
                    favorite = excluded.favorite,
                    rating = excluded.rating,
                    play_count = excluded.play_count,
                    last_played_at = excluded.last_played_at,
                    fingerprint = excluded.fingerprint,
                    updated_at = excluded.updated_at",
            )?;
            for r in records {
                check_non_empty(&r.library_id, "library_id is required")?;
                check_non_empty(&r.id, "track id is required")?;
                let genres_json = serde_json::to_string(&r.genres)?;
                stmt.execute(params![
                    r.library_id,
                    r.id,
                    r.title,
                    r.artist_id,
                    r.artist_name,
                    r.album_id,
                    r.album_name,
                    genres_json,
                    r.duration_ms,
                    r.bpm,
                    i64::from(r.favorite),
                    r.rating,
                    r.play_count,
                    r.last_played_at,
                    r.fingerprint,
                    r.updated_at,
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn delete_remote_tracks(
        &mut self,
        library_id: &str,
        track_ids: &[String],
    ) -> Result<usize, StoreError> {
        self.delete_by_track_ids(
            library_id,
            track_ids,
            &["DELETE FROM remote_tracks WHERE library_id = ?1 AND id = ?2"],
        )
    }

    pub fn list_remote_tracks(
        &self,
        library_id: &str,
    ) -> Result<Vec<RemoteTrackRecord>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let mut stmt = self.connection.prepare(
            "SELECT library_id, id, title, artist_id, artist_name, album_id, album_name,
                    genres_json, duration_ms, bpm, favorite, rating, play_count,
                    last_played_at, fingerprint, updated_at
             FROM remote_tracks
             WHERE library_id = ?1",
        )?;
        let mut rows = stmt.query(params![library_id])?;
        let mut items = Vec::new();
        while let Some(row) = rows.next()? {
            items.push(row_to_remote_track(row)?);
        }
        Ok(items)
    }
}
