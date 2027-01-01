use crate::{LyricsCacheEntry, Scope, Store, StoreError};
use rusqlite::{params, OptionalExtension};

const MAX_ENTRIES: u32 = 2000;

impl Store {
    /// Read an unexpired entry for exactly this media revision.
    pub fn lyrics_cache(
        &self,
        scope: &Scope,
        now: i64,
    ) -> Result<Option<LyricsCacheEntry>, StoreError> {
        scope.validate()?;
        let row = self
            .connection
            .prepare_cached(
                "SELECT fetched_at, expires_at, cascade_failures, payload FROM lyrics_cache
                 WHERE server_id = ?1 AND account_id = ?2 AND song_id = ?3
                   AND media_version = ?4 AND expires_at > ?5",
            )?
            .query_row(
                params![
                    scope.server_id,
                    scope.account_id,
                    scope.song_id,
                    scope.media_version,
                    now
                ],
                |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, u32>(2)?,
                        row.get::<_, String>(3)?,
                    ))
                },
            )
            .optional()?;
        row.map(|(fetched_at, expires_at, cascade_failures, payload)| {
            Ok(LyricsCacheEntry {
                fetched_at,
                expires_at,
                cascade_failures,
                payload: serde_json::from_str(&payload)?,
            })
        })
        .transpose()
    }

    pub fn put_lyrics_cache(
        &mut self,
        scope: &Scope,
        entry: &LyricsCacheEntry,
    ) -> Result<(), StoreError> {
        scope.validate()?;
        let payload = entry.payload_text()?;
        let transaction = self.connection.transaction()?;
        transaction.execute(
            "INSERT OR REPLACE INTO lyrics_cache VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                scope.server_id,
                scope.account_id,
                scope.song_id,
                scope.media_version,
                entry.fetched_at,
                entry.expires_at,
                entry.cascade_failures,
                payload
            ],
        )?;
        transaction.execute(
            "DELETE FROM lyrics_cache WHERE rowid IN (
                SELECT rowid FROM lyrics_cache
                ORDER BY (expires_at <= ?1) ASC, fetched_at DESC, rowid DESC
                LIMIT -1 OFFSET ?2)",
            params![entry.fetched_at, MAX_ENTRIES],
        )?;
        transaction.commit()?;
        Ok(())
    }

    /// Count one word-level attempt that found nothing, if the entry still exists.
    pub fn record_cascade_failure(&self, scope: &Scope) -> Result<(), StoreError> {
        scope.validate()?;
        self.connection.execute(
            "UPDATE lyrics_cache SET cascade_failures = cascade_failures + 1
             WHERE server_id = ?1 AND account_id = ?2 AND song_id = ?3 AND media_version = ?4",
            params![
                scope.server_id,
                scope.account_id,
                scope.song_id,
                scope.media_version
            ],
        )?;
        Ok(())
    }

    /// Drop fetched lyrics. Manual bindings are user data and stay.
    pub fn clear_lyrics_cache(&self) -> Result<(), StoreError> {
        self.connection.execute_batch(
            "DELETE FROM lyrics_cache;
             DELETE FROM server_lyrics_cache;
             DELETE FROM remote_lyrics_id_cache;
             PRAGMA wal_checkpoint(TRUNCATE);",
        )?;
        Ok(())
    }

    pub fn delete_lyrics_cache_for_song(
        &self,
        server_id: &str,
        song_id: &str,
    ) -> Result<usize, StoreError> {
        let mut removed = self.connection.execute(
            "DELETE FROM lyrics_cache WHERE server_id = ?1 AND song_id = ?2",
            params![server_id, song_id],
        )?;
        removed += self.connection.execute(
            "DELETE FROM server_lyrics_cache WHERE server_id = ?1 AND song_id = ?2",
            params![server_id, song_id],
        )?;
        Ok(removed)
    }

    /// Best-effort read of any already-cached lyrics text for `(library_id, track_id)`
    /// across `local_tracks`, `lyrics_cache`, and `server_lyrics_cache` (zero network).
    pub fn cached_lyrics_text(&self, library_id: &str, track_id: &str) -> Option<String> {
        let queries = [
            "SELECT lyrics FROM local_tracks WHERE library_id = ?1 AND id = ?2 AND lyrics IS NOT NULL AND lyrics <> ''",
            "SELECT payload FROM lyrics_cache WHERE server_id = ?1 AND song_id = ?2 AND payload <> '' ORDER BY fetched_at DESC LIMIT 1",
            "SELECT payload_json FROM server_lyrics_cache WHERE server_id = ?1 AND song_id = ?2 AND has_lyrics = 1 AND payload_json <> '' ORDER BY fetched_at DESC LIMIT 1",
        ];
        for sql in queries {
            if let Ok(Some(text)) = self
                .connection
                .query_row(sql, params![library_id, track_id], |r| {
                    r.get::<_, String>(0)
                })
                .optional()
            {
                return Some(text);
            }
        }
        None
    }
}
