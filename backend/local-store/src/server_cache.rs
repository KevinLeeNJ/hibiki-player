use crate::{Store, StoreError};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

const ACCESS_TOUCH_INTERVAL_MS: i64 = 60_000;
const MAX_SERVER_LYRICS_ENTRIES: i64 = 4000;
const MAX_REMOTE_LYRICS_ID_ENTRIES: i64 = 2000;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerSyncResult {
    pub generation: i64,
    pub changed: bool,
    pub watermark: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerApiCacheEntry {
    pub server_id: String,
    pub cache_key: String,
    pub category: String,
    pub entity_id: Option<String>,
    pub generation: i64,
    pub payload_json: String,
    pub byte_size: i64,
    pub fetched_at: i64,
    pub accessed_at: i64,
    pub expires_at: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerLyricsCacheEntry {
    pub server_id: String,
    pub account_id: String,
    pub song_id: String,
    pub media_revision: String,
    pub has_lyrics: bool,
    pub payload_json: String,
    pub fetched_at: i64,
    pub accessed_at: i64,
    pub expires_at: i64,
}

impl Store {
    fn current_server_generation(&self, server_id: &str) -> Result<i64, StoreError> {
        let gen: Option<i64> = self
            .connection
            .query_row(
                "SELECT generation FROM server_sync_state WHERE server_id = ?1",
                params![server_id],
                |r| r.get(0),
            )
            .optional()?;
        Ok(gen.unwrap_or(1))
    }

    pub fn sync_server_watermark(
        &mut self,
        server_id: &str,
        watermark: &str,
        now_ms: i64,
    ) -> Result<ServerSyncResult, StoreError> {
        if server_id.trim().is_empty() {
            return Err(StoreError::InvalidInput("server_id is required"));
        }
        let tx = self.connection.transaction()?;
        let existing: Option<(String, i64)> = tx
            .query_row(
                "SELECT watermark, generation FROM server_sync_state WHERE server_id = ?1",
                params![server_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let result = match existing {
            None => {
                tx.execute(
                    "INSERT INTO server_sync_state
                     (server_id, watermark, generation, last_checked_at, updated_at)
                     VALUES (?1, ?2, 1, ?3, ?3)",
                    params![server_id, watermark, now_ms],
                )?;
                ServerSyncResult {
                    generation: 1,
                    changed: false,
                    watermark: watermark.to_string(),
                }
            }
            Some((stored_wm, gen)) if stored_wm == watermark => {
                tx.execute(
                    "UPDATE server_sync_state SET last_checked_at = ?2 WHERE server_id = ?1",
                    params![server_id, now_ms],
                )?;
                ServerSyncResult {
                    generation: gen,
                    changed: false,
                    watermark: stored_wm,
                }
            }
            Some((_, gen)) => {
                let next_gen = gen + 1;
                tx.execute(
                    "UPDATE server_sync_state
                     SET watermark = ?2, generation = ?3, last_checked_at = ?4, updated_at = ?4
                     WHERE server_id = ?1",
                    params![server_id, watermark, next_gen, now_ms],
                )?;
                tx.execute(
                    "DELETE FROM server_api_cache WHERE server_id = ?1",
                    params![server_id],
                )?;
                ServerSyncResult {
                    generation: next_gen,
                    changed: true,
                    watermark: watermark.to_string(),
                }
            }
        };
        tx.commit()?;
        Ok(result)
    }

    pub fn get_server_api_cache(
        &self,
        server_id: &str,
        cache_key: &str,
        now_ms: i64,
        allow_stale: bool,
    ) -> Result<Option<(ServerApiCacheEntry, bool)>, StoreError> {
        if server_id.trim().is_empty() || cache_key.trim().is_empty() {
            return Err(StoreError::InvalidInput(
                "server_id and cache_key are required",
            ));
        }
        let current_gen = self.current_server_generation(server_id)?;
        let row = self
            .connection
            .prepare_cached(
                "SELECT server_id, cache_key, category, entity_id, generation,
                        payload_json, byte_size, fetched_at, accessed_at, expires_at
                 FROM server_api_cache
                 WHERE server_id = ?1 AND cache_key = ?2",
            )?
            .query_row(params![server_id, cache_key], |r| {
                Ok(ServerApiCacheEntry {
                    server_id: r.get(0)?,
                    cache_key: r.get(1)?,
                    category: r.get(2)?,
                    entity_id: r.get(3)?,
                    generation: r.get(4)?,
                    payload_json: r.get(5)?,
                    byte_size: r.get(6)?,
                    fetched_at: r.get(7)?,
                    accessed_at: r.get(8)?,
                    expires_at: r.get(9)?,
                })
            })
            .optional()?;
        let Some(mut entry) = row else {
            return Ok(None);
        };
        let gen_mismatch = entry.generation != current_gen;
        let is_expired = gen_mismatch || entry.expires_at <= now_ms;
        if is_expired && !allow_stale {
            return Ok(None);
        }
        if !is_expired && now_ms.saturating_sub(entry.accessed_at) > ACCESS_TOUCH_INTERVAL_MS {
            let _ = self.connection.execute(
                "UPDATE server_api_cache SET accessed_at = ?3
                 WHERE server_id = ?1 AND cache_key = ?2",
                params![server_id, cache_key, now_ms],
            );
            entry.accessed_at = now_ms;
        }
        Ok(Some((entry, is_expired)))
    }

    pub fn put_server_api_cache(
        &mut self,
        entry: &ServerApiCacheEntry,
        max_bytes: i64,
        now_ms: i64,
    ) -> Result<(), StoreError> {
        if entry.server_id.trim().is_empty() || entry.cache_key.trim().is_empty() {
            return Err(StoreError::InvalidInput(
                "server_id and cache_key are required",
            ));
        }
        let byte_size = if entry.byte_size > 0 {
            entry.byte_size
        } else {
            (entry.cache_key.len() + entry.payload_json.len()) as i64
        };
        let gen = self.current_server_generation(&entry.server_id)?;
        let tx = self.connection.transaction()?;
        tx.execute(
            "INSERT INTO server_api_cache (
                server_id, cache_key, category, entity_id, generation,
                payload_json, byte_size, fetched_at, accessed_at, expires_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(server_id, cache_key) DO UPDATE SET
                category = excluded.category,
                entity_id = excluded.entity_id,
                generation = excluded.generation,
                payload_json = excluded.payload_json,
                byte_size = excluded.byte_size,
                fetched_at = excluded.fetched_at,
                accessed_at = excluded.accessed_at,
                expires_at = excluded.expires_at",
            params![
                entry.server_id,
                entry.cache_key,
                entry.category,
                entry.entity_id,
                gen,
                entry.payload_json,
                byte_size,
                entry.fetched_at,
                entry.accessed_at,
                entry.expires_at,
            ],
        )?;
        prune_server_api_tx(&tx, max_bytes, now_ms)?;
        tx.commit()?;
        Ok(())
    }

    pub fn prune_server_api_cache(
        &mut self,
        max_bytes: i64,
        now_ms: i64,
    ) -> Result<usize, StoreError> {
        let tx = self.connection.transaction()?;
        let removed = prune_server_api_tx(&tx, max_bytes, now_ms)?;
        tx.commit()?;
        Ok(removed)
    }

    pub fn invalidate_server_api_cache(
        &mut self,
        server_id: &str,
        categories: &[String],
        entity_id: Option<&str>,
    ) -> Result<usize, StoreError> {
        if server_id.trim().is_empty() {
            return Err(StoreError::InvalidInput("server_id is required"));
        }
        if categories.is_empty() && entity_id.is_none() {
            return Ok(self.connection.execute(
                "DELETE FROM server_api_cache WHERE server_id = ?1",
                params![server_id],
            )?);
        }
        let mut removed = 0usize;
        if categories.is_empty() {
            if let Some(eid) = entity_id {
                removed += self.connection.execute(
                    "DELETE FROM server_api_cache WHERE server_id = ?1 AND entity_id = ?2",
                    params![server_id, eid],
                )?;
            }
            return Ok(removed);
        }
        for category in categories {
            removed += match entity_id {
                Some(eid) => self.connection.execute(
                    "DELETE FROM server_api_cache
                     WHERE server_id = ?1 AND category = ?2 AND entity_id = ?3",
                    params![server_id, category, eid],
                )?,
                None => self.connection.execute(
                    "DELETE FROM server_api_cache WHERE server_id = ?1 AND category = ?2",
                    params![server_id, category],
                )?,
            };
        }
        Ok(removed)
    }

    pub fn clear_server_api_cache(&mut self, server_id: Option<&str>) -> Result<(), StoreError> {
        let tx = self.connection.transaction()?;
        match server_id {
            Some(sid) => {
                tx.execute(
                    "DELETE FROM server_api_cache WHERE server_id = ?1",
                    params![sid],
                )?;
                tx.execute(
                    "DELETE FROM server_sync_state WHERE server_id = ?1",
                    params![sid],
                )?;
                tx.execute(
                    "DELETE FROM server_lyrics_cache WHERE server_id = ?1",
                    params![sid],
                )?;
            }
            None => {
                tx.execute("DELETE FROM server_api_cache", [])?;
                tx.execute("DELETE FROM server_sync_state", [])?;
                tx.execute("DELETE FROM server_lyrics_cache", [])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn server_api_cache_stats(&self) -> Result<(u64, usize), StoreError> {
        let (bytes, count): (i64, i64) = self.connection.query_row(
            "SELECT COALESCE(SUM(byte_size), 0), COUNT(*) FROM server_api_cache",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        Ok((bytes.max(0) as u64, count.max(0) as usize))
    }

    pub fn cache_table_counts(&self) -> Result<(usize, usize), StoreError> {
        let lyrics_count: i64 = self.connection.query_row(
            "SELECT (SELECT COUNT(*) FROM lyrics_cache)
                  + (SELECT COUNT(*) FROM server_lyrics_cache)
                  + (SELECT COUNT(*) FROM remote_lyrics_id_cache)",
            [],
            |r| r.get(0),
        )?;
        let waveform_count: i64 =
            self.connection
                .query_row("SELECT COUNT(*) FROM waveform_peaks", [], |r| r.get(0))?;
        Ok((lyrics_count.max(0) as usize, waveform_count.max(0) as usize))
    }

    pub fn get_server_lyrics_cache(
        &self,
        server_id: &str,
        account_id: &str,
        song_id: &str,
        media_revision: &str,
        now_ms: i64,
    ) -> Result<Option<ServerLyricsCacheEntry>, StoreError> {
        let row = self
            .connection
            .prepare_cached(
                "SELECT server_id, account_id, song_id, media_revision, has_lyrics,
                        payload_json, fetched_at, accessed_at, expires_at
                 FROM server_lyrics_cache
                 WHERE server_id = ?1 AND account_id = ?2 AND song_id = ?3
                   AND media_revision = ?4 AND expires_at > ?5",
            )?
            .query_row(
                params![server_id, account_id, song_id, media_revision, now_ms],
                |r| {
                    Ok(ServerLyricsCacheEntry {
                        server_id: r.get(0)?,
                        account_id: r.get(1)?,
                        song_id: r.get(2)?,
                        media_revision: r.get(3)?,
                        has_lyrics: r.get::<_, i64>(4)? != 0,
                        payload_json: r.get(5)?,
                        fetched_at: r.get(6)?,
                        accessed_at: r.get(7)?,
                        expires_at: r.get(8)?,
                    })
                },
            )
            .optional()?;
        let Some(mut entry) = row else {
            return Ok(None);
        };
        if now_ms.saturating_sub(entry.accessed_at) > ACCESS_TOUCH_INTERVAL_MS {
            let _ = self.connection.execute(
                "UPDATE server_lyrics_cache SET accessed_at = ?4
                 WHERE server_id = ?1 AND account_id = ?2 AND song_id = ?3",
                params![server_id, account_id, song_id, now_ms],
            );
            entry.accessed_at = now_ms;
        }
        Ok(Some(entry))
    }

    pub fn put_server_lyrics_cache(
        &mut self,
        entry: &ServerLyricsCacheEntry,
        now_ms: i64,
    ) -> Result<(), StoreError> {
        let tx = self.connection.transaction()?;
        tx.execute(
            "INSERT INTO server_lyrics_cache (
                server_id, account_id, song_id, media_revision, has_lyrics,
                payload_json, fetched_at, accessed_at, expires_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(server_id, account_id, song_id) DO UPDATE SET
                media_revision = excluded.media_revision,
                has_lyrics = excluded.has_lyrics,
                payload_json = excluded.payload_json,
                fetched_at = excluded.fetched_at,
                accessed_at = excluded.accessed_at,
                expires_at = excluded.expires_at",
            params![
                entry.server_id,
                entry.account_id,
                entry.song_id,
                entry.media_revision,
                i64::from(entry.has_lyrics),
                entry.payload_json,
                entry.fetched_at,
                entry.accessed_at,
                entry.expires_at,
            ],
        )?;
        tx.execute(
            "DELETE FROM server_lyrics_cache WHERE rowid IN (
                SELECT rowid FROM server_lyrics_cache
                ORDER BY (expires_at <= ?1) ASC, accessed_at DESC, rowid DESC
                LIMIT -1 OFFSET ?2)",
            params![now_ms, MAX_SERVER_LYRICS_ENTRIES],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn get_remote_lyrics_id_cache(
        &self,
        source: &str,
        remote_song_id: &str,
        fetch_roma: bool,
        fetch_trans: bool,
        now_ms: i64,
    ) -> Result<Option<String>, StoreError> {
        let row: Option<(String, i64)> = self
            .connection
            .prepare_cached(
                "SELECT payload, accessed_at FROM remote_lyrics_id_cache
                 WHERE remote_source = ?1 AND remote_song_id = ?2
                   AND fetch_romanization = ?3 AND fetch_translation = ?4
                   AND expires_at > ?5",
            )?
            .query_row(
                params![
                    source,
                    remote_song_id,
                    i64::from(fetch_roma),
                    i64::from(fetch_trans),
                    now_ms
                ],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((payload, accessed_at)) = row else {
            return Ok(None);
        };
        if now_ms.saturating_sub(accessed_at) > ACCESS_TOUCH_INTERVAL_MS {
            let _ = self.connection.execute(
                "UPDATE remote_lyrics_id_cache SET accessed_at = ?5
                 WHERE remote_source = ?1 AND remote_song_id = ?2
                   AND fetch_romanization = ?3 AND fetch_translation = ?4",
                params![
                    source,
                    remote_song_id,
                    i64::from(fetch_roma),
                    i64::from(fetch_trans),
                    now_ms
                ],
            );
        }
        Ok(Some(payload))
    }

    #[allow(clippy::too_many_arguments)]
    pub fn put_remote_lyrics_id_cache(
        &mut self,
        source: &str,
        remote_song_id: &str,
        fetch_roma: bool,
        fetch_trans: bool,
        payload: &str,
        now_ms: i64,
        expires_at: i64,
    ) -> Result<(), StoreError> {
        let tx = self.connection.transaction()?;
        tx.execute(
            "INSERT INTO remote_lyrics_id_cache (
                remote_source, remote_song_id, fetch_romanization, fetch_translation,
                payload, fetched_at, accessed_at, expires_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7)
             ON CONFLICT(remote_source, remote_song_id, fetch_romanization, fetch_translation)
             DO UPDATE SET
                payload = excluded.payload,
                fetched_at = excluded.fetched_at,
                accessed_at = excluded.accessed_at,
                expires_at = excluded.expires_at",
            params![
                source,
                remote_song_id,
                i64::from(fetch_roma),
                i64::from(fetch_trans),
                payload,
                now_ms,
                expires_at
            ],
        )?;
        tx.execute(
            "DELETE FROM remote_lyrics_id_cache WHERE rowid IN (
                SELECT rowid FROM remote_lyrics_id_cache
                ORDER BY (expires_at <= ?1) ASC, accessed_at DESC, rowid DESC
                LIMIT -1 OFFSET ?2)",
            params![now_ms, MAX_REMOTE_LYRICS_ID_ENTRIES],
        )?;
        tx.commit()?;
        Ok(())
    }
}

fn prune_server_api_tx(
    tx: &rusqlite::Transaction<'_>,
    max_bytes: i64,
    now_ms: i64,
) -> Result<usize, StoreError> {
    let mut removed = tx.execute(
        "DELETE FROM server_api_cache WHERE expires_at <= ?1",
        params![now_ms],
    )?;
    let budget = max_bytes.max(0);
    let total: i64 = tx.query_row(
        "SELECT COALESCE(SUM(byte_size), 0) FROM server_api_cache",
        [],
        |r| r.get(0),
    )?;
    if total > budget {
        let mut stmt = tx.prepare(
            "SELECT server_id, cache_key, byte_size FROM server_api_cache
             ORDER BY accessed_at ASC, fetched_at ASC",
        )?;
        let rows: Vec<(String, String, i64)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        drop(stmt);

        let mut remaining = total;
        for (sid, key, size) in rows {
            if remaining <= budget {
                break;
            }
            removed += tx.execute(
                "DELETE FROM server_api_cache WHERE server_id = ?1 AND cache_key = ?2",
                params![sid, key],
            )?;
            remaining = remaining.saturating_sub(size);
        }
    }
    Ok(removed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_api(
        server_id: &str,
        key: &str,
        cat: &str,
        entity: Option<&str>,
        expires_at: i64,
    ) -> ServerApiCacheEntry {
        ServerApiCacheEntry {
            server_id: server_id.into(),
            cache_key: key.into(),
            category: cat.into(),
            entity_id: entity.map(String::from),
            generation: 1,
            payload_json: "{\"ok\":true}".into(),
            byte_size: 100,
            fetched_at: 100,
            accessed_at: 100,
            expires_at,
        }
    }

    #[test]
    fn watermark_change_bumps_generation_and_clears_server_cache() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(&dir.path().join("hibiki.sqlite")).unwrap();

        let s1 = store.sync_server_watermark("s1", "scan:1", 10).unwrap();
        assert!(!s1.changed);
        assert_eq!(s1.generation, 1);

        store
            .put_server_api_cache(
                &sample_api("s1", "album:1", "album_detail", Some("1"), 5000),
                10_000,
                10,
            )
            .unwrap();
        store
            .put_server_api_cache(
                &sample_api("s2", "album:1", "album_detail", Some("1"), 5000),
                10_000,
                10,
            )
            .unwrap();

        let same = store.sync_server_watermark("s1", "scan:1", 20).unwrap();
        assert!(!same.changed);
        assert!(store
            .get_server_api_cache("s1", "album:1", 20, false)
            .unwrap()
            .is_some());

        let changed = store.sync_server_watermark("s1", "scan:2", 30).unwrap();
        assert!(changed.changed);
        assert_eq!(changed.generation, 2);
        assert!(store
            .get_server_api_cache("s1", "album:1", 30, false)
            .unwrap()
            .is_none());
        // Unrelated server cache stays intact.
        assert!(store
            .get_server_api_cache("s2", "album:1", 30, false)
            .unwrap()
            .is_some());
    }

    #[test]
    fn supports_stale_fallback_and_category_invalidation() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(&dir.path().join("hibiki.sqlite")).unwrap();

        store
            .put_server_api_cache(
                &sample_api("s1", "song:1", "song_detail", Some("1"), 500),
                10_000,
                100,
            )
            .unwrap();
        store
            .put_server_api_cache(
                &sample_api("s1", "genres", "genre_list", None, 5000),
                10_000,
                100,
            )
            .unwrap();

        assert!(store
            .get_server_api_cache("s1", "song:1", 600, false)
            .unwrap()
            .is_none());
        let (stale, is_expired) = store
            .get_server_api_cache("s1", "song:1", 600, true)
            .unwrap()
            .unwrap();
        assert!(is_expired);
        assert_eq!(stale.entity_id.as_deref(), Some("1"));

        let removed = store
            .invalidate_server_api_cache("s1", &["song_detail".into()], Some("1"))
            .unwrap();
        assert_eq!(removed, 1);
        assert!(store
            .get_server_api_cache("s1", "genres", 600, false)
            .unwrap()
            .is_some());
    }

    #[test]
    fn server_lyrics_respects_media_revision_and_remote_id_round_trips() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(&dir.path().join("hibiki.sqlite")).unwrap();

        let entry = ServerLyricsCacheEntry {
            server_id: "s1".into(),
            account_id: "u1".into(),
            song_id: "song1".into(),
            media_revision: "size:100|u:1|l:0".into(),
            has_lyrics: true,
            payload_json: "{\"lyrics\":\"hi\"}".into(),
            fetched_at: 100,
            accessed_at: 100,
            expires_at: 10_000,
        };
        store.put_server_lyrics_cache(&entry, 100).unwrap();
        assert!(store
            .get_server_lyrics_cache("s1", "u1", "song1", "size:100|u:1|l:0", 200)
            .unwrap()
            .is_some());
        assert!(store
            .get_server_lyrics_cache("s1", "u1", "song1", "size:200|u:2|l:0", 200)
            .unwrap()
            .is_none());

        store
            .put_remote_lyrics_id_cache("NetEase", "42", false, true, "{\"ok\":1}", 100, 10_000)
            .unwrap();
        assert_eq!(
            store
                .get_remote_lyrics_id_cache("NetEase", "42", false, true, 200)
                .unwrap()
                .as_deref(),
            Some("{\"ok\":1}")
        );
        assert_eq!(store.cache_table_counts().unwrap(), (2, 0));

        store.clear_lyrics_cache().unwrap();
        assert_eq!(store.cache_table_counts().unwrap(), (0, 0));
    }
}
