use super::model::{LocalPlayQueue, LocalTrack};
use super::{check_non_empty, now_millis};
use crate::{Store, StoreError};
use rusqlite::{params, OptionalExtension};

impl Store {
    pub fn set_local_favorite(
        &mut self,
        library_id: &str,
        item_type: &str,
        item_ids: &[String],
        favorite: bool,
    ) -> Result<(), StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let now = if favorite { Some(now_millis()) } else { None };
        let tx = self.connection.transaction()?;
        {
            let mut stmt = tx.prepare_cached(
                "INSERT INTO local_user_data (library_id, item_type, item_id, favorite, starred_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(library_id, item_type, item_id) DO UPDATE SET
                     favorite = excluded.favorite,
                     starred_at = excluded.starred_at",
            )?;
            for id in item_ids {
                stmt.execute(params![library_id, item_type, id, i64::from(favorite), now])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn set_local_rating(
        &mut self,
        library_id: &str,
        item_type: &str,
        item_ids: &[String],
        rating: i64,
    ) -> Result<(), StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let clamped = rating.clamp(0, 5);
        let stored_rating = (clamped > 0).then_some(clamped);
        let rated_at = stored_rating.map(|_| now_millis());
        let tx = self.connection.transaction()?;
        {
            let mut stmt = tx.prepare_cached(
                "INSERT INTO local_user_data (library_id, item_type, item_id, rating, rated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(library_id, item_type, item_id) DO UPDATE SET
                     rating = excluded.rating,
                     rated_at = excluded.rated_at",
            )?;
            for id in item_ids {
                stmt.execute(params![library_id, item_type, id, stored_rating, rated_at])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn record_local_scrobble(
        &mut self,
        library_id: &str,
        song_id: &str,
        submission: bool,
    ) -> Result<(), StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        check_non_empty(song_id, "song_id is required")?;
        let now = now_millis();
        let inc = i64::from(submission);
        self.connection.execute(
            "INSERT INTO local_user_data (library_id, item_type, item_id, play_count, last_played_at)
             VALUES (?1, 'song', ?2, ?3, ?4)
             ON CONFLICT(library_id, item_type, item_id) DO UPDATE SET
                 play_count = local_user_data.play_count + excluded.play_count,
                 last_played_at = excluded.last_played_at",
            params![library_id, song_id, inc, now],
        )?;
        Ok(())
    }

    pub fn save_local_play_queue(
        &mut self,
        library_id: &str,
        track_ids: &[String],
        current_index: i64,
        position_ms: i64,
    ) -> Result<(), StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let now = now_millis();
        let ids_json = serde_json::to_string(track_ids)?;
        self.connection.execute(
            "INSERT INTO local_play_queue (library_id, current_index, position_ms, track_ids_json, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(library_id) DO UPDATE SET
                 current_index = excluded.current_index,
                 position_ms = excluded.position_ms,
                 track_ids_json = excluded.track_ids_json,
                 updated_at = excluded.updated_at",
            params![library_id, current_index, position_ms, ids_json, now],
        )?;
        Ok(())
    }

    pub fn local_play_queue(&self, library_id: &str) -> Result<Option<LocalPlayQueue>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let row = self
            .connection
            .query_row(
                "SELECT current_index, position_ms, track_ids_json, updated_at
                 FROM local_play_queue WHERE library_id = ?1",
                params![library_id],
                |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, i64>(3)?,
                    ))
                },
            )
            .optional()?;
        let Some((current_index, position_ms, ids_json, updated_at)) = row else {
            return Ok(None);
        };
        let ids: Vec<String> = serde_json::from_str(&ids_json).unwrap_or_default();
        let mut songs: Vec<LocalTrack> = Vec::with_capacity(ids.len());
        for id in ids {
            if let Some(track) = self.local_song_detail(library_id, &id)? {
                songs.push(track);
            }
        }
        Ok(Some(LocalPlayQueue {
            current_index,
            position_ms,
            updated_at,
            songs,
        }))
    }
}
