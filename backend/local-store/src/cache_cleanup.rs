use crate::{Store, StoreError};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntityMetadataRef {
    pub server_id: String,
    pub entity_type: String,
    pub entity_id: String,
    pub name: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub image_id: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrphanedEntityRef {
    pub server_id: String,
    pub entity_type: String,
    pub name: String,
    pub artist: String,
    pub album: String,
    pub image_id: String,
}

pub fn escape_like_prefix(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        if ch == '\\' || ch == '%' || ch == '_' {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

impl Store {
    pub fn reconcile_entity_refs(
        &mut self,
        refs: &[EntityMetadataRef],
        now_ms: i64,
    ) -> Result<Vec<OrphanedEntityRef>, StoreError> {
        if refs.is_empty() {
            return Ok(Vec::new());
        }
        let tx = self.connection.transaction()?;
        let mut candidates: HashSet<OrphanedEntityRef> = HashSet::new();

        for incoming in refs {
            let sid = incoming.server_id.trim();
            let etype = incoming.entity_type.trim().to_ascii_lowercase();
            let eid = incoming.entity_id.trim();
            if sid.is_empty() || etype.is_empty() || eid.is_empty() {
                continue;
            }
            let name = incoming.name.trim();
            let artist = incoming.artist.trim();
            let album = incoming.album.trim();
            let image_id = incoming.image_id.trim();

            let prev: Option<(String, String, String, String)> = tx
                .query_row(
                    "SELECT name, artist, album, image_id
                     FROM entity_metadata_refs
                     WHERE server_id = ?1 AND entity_type = ?2 AND entity_id = ?3",
                    params![sid, etype, eid],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .optional()?;

            if let Some((old_name, old_artist, old_album, old_image_id)) = prev {
                if old_name == name
                    && old_artist == artist
                    && old_album == album
                    && old_image_id == image_id
                {
                    continue;
                }
                if etype == "song"
                    && (old_name != name || old_artist != artist || old_album != album)
                {
                    tx.execute(
                        "DELETE FROM lyrics_cache WHERE server_id = ?1 AND song_id = ?2",
                        params![sid, eid],
                    )?;
                    tx.execute(
                        "DELETE FROM server_lyrics_cache WHERE server_id = ?1 AND song_id = ?2",
                        params![sid, eid],
                    )?;
                }
                candidates.insert(OrphanedEntityRef {
                    server_id: sid.to_string(),
                    entity_type: etype.clone(),
                    name: old_name,
                    artist: old_artist,
                    album: old_album,
                    image_id: old_image_id,
                });
            }

            tx.execute(
                "INSERT INTO entity_metadata_refs
                 (server_id, entity_type, entity_id, name, artist, album, image_id, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT(server_id, entity_type, entity_id) DO UPDATE SET
                    name = excluded.name,
                    artist = excluded.artist,
                    album = excluded.album,
                    image_id = excluded.image_id,
                    updated_at = excluded.updated_at",
                params![sid, etype, eid, name, artist, album, image_id, now_ms],
            )?;
        }

        let orphans = filter_orphaned_candidates(&tx, candidates)?;
        tx.commit()?;
        Ok(orphans)
    }

    pub fn delete_metadata_cache_by_prefixes(
        &mut self,
        prefixes: &[String],
    ) -> Result<usize, StoreError> {
        let mut removed = 0usize;
        for prefix in prefixes {
            let trimmed = prefix.trim();
            if trimmed.is_empty() {
                continue;
            }
            let pattern = format!("{}%", escape_like_prefix(trimmed));
            removed += self.connection.execute(
                "DELETE FROM metadata_enrichment_cache WHERE cache_key LIKE ?1 ESCAPE '\\'",
                params![pattern],
            )?;
        }
        Ok(removed)
    }

    pub fn purge_server_store_data(
        &mut self,
        server_id: &str,
    ) -> Result<Vec<OrphanedEntityRef>, StoreError> {
        let sid = server_id.trim();
        if sid.is_empty() {
            return Err(StoreError::InvalidInput("server_id is required"));
        }
        let tx = self.connection.transaction()?;
        let mut candidates: HashSet<OrphanedEntityRef> = HashSet::new();
        {
            let mut stmt = tx.prepare(
                "SELECT entity_type, name, artist, album, image_id
                 FROM entity_metadata_refs WHERE server_id = ?1",
            )?;
            let rows = stmt.query_map(params![sid], |r| {
                Ok(OrphanedEntityRef {
                    server_id: sid.to_string(),
                    entity_type: r.get(0)?,
                    name: r.get(1)?,
                    artist: r.get(2)?,
                    album: r.get(3)?,
                    image_id: r.get(4)?,
                })
            })?;
            for row in rows {
                candidates.insert(row?);
            }
        }
        tx.execute(
            "DELETE FROM entity_metadata_refs WHERE server_id = ?1",
            params![sid],
        )?;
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
        tx.execute(
            "DELETE FROM lyrics_cache WHERE server_id = ?1",
            params![sid],
        )?;
        tx.execute(
            "DELETE FROM lyrics_bindings WHERE server_id = ?1",
            params![sid],
        )?;
        let waveform_pattern = format!("{}:%", escape_like_prefix(sid));
        tx.execute(
            "DELETE FROM waveform_peaks WHERE cache_key LIKE ?1 ESCAPE '\\'",
            params![waveform_pattern],
        )?;
        let orphans = filter_orphaned_candidates(&tx, candidates)?;
        tx.commit()?;
        let _ = self
            .connection
            .execute_batch("PRAGMA wal_checkpoint(PASSIVE);");
        Ok(orphans)
    }

    pub fn delete_local_track_caches(
        &mut self,
        library_id: &str,
        removed_track_ids: &[String],
    ) -> Result<Vec<OrphanedEntityRef>, StoreError> {
        if removed_track_ids.is_empty() {
            return Ok(Vec::new());
        }
        let tx = self.connection.transaction()?;
        let mut candidates: HashSet<OrphanedEntityRef> = HashSet::new();
        for tid in removed_track_ids {
            let row: Option<(String, String, String, String)> = tx
                .query_row(
                    "SELECT name, artist, album, image_id
                     FROM entity_metadata_refs
                     WHERE server_id = ?1 AND entity_type = 'song' AND entity_id = ?2",
                    params![library_id, tid],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .optional()?;
            if let Some((name, artist, album, image_id)) = row {
                candidates.insert(OrphanedEntityRef {
                    server_id: library_id.to_string(),
                    entity_type: "song".into(),
                    name,
                    artist,
                    album,
                    image_id,
                });
            }
            tx.execute(
                "DELETE FROM entity_metadata_refs
                 WHERE server_id = ?1 AND entity_type = 'song' AND entity_id = ?2",
                params![library_id, tid],
            )?;
            tx.execute(
                "DELETE FROM lyrics_cache WHERE server_id = ?1 AND song_id = ?2",
                params![library_id, tid],
            )?;
            tx.execute(
                "DELETE FROM server_lyrics_cache WHERE server_id = ?1 AND song_id = ?2",
                params![library_id, tid],
            )?;
            let wf_pattern = format!(
                "{}:{}%",
                escape_like_prefix(library_id),
                escape_like_prefix(tid)
            );
            tx.execute(
                "DELETE FROM waveform_peaks WHERE cache_key LIKE ?1 ESCAPE '\\'",
                params![wf_pattern],
            )?;
        }
        let orphans = filter_orphaned_candidates(&tx, candidates)?;
        tx.commit()?;
        Ok(orphans)
    }
}

fn filter_orphaned_candidates(
    tx: &rusqlite::Transaction<'_>,
    candidates: HashSet<OrphanedEntityRef>,
) -> Result<Vec<OrphanedEntityRef>, StoreError> {
    let mut orphans = Vec::new();
    for cand in candidates {
        let ref_exists: bool = tx.query_row(
            "SELECT EXISTS(
                SELECT 1 FROM entity_metadata_refs
                WHERE entity_type = ?1
                  AND lower(name) = lower(?2)
                  AND lower(artist) = lower(?3)
                  AND lower(album) = lower(?4)
            )",
            params![cand.entity_type, cand.name, cand.artist, cand.album],
            |r| r.get(0),
        )?;
        let image_still_used = !cand.image_id.is_empty()
            && tx.query_row(
                "SELECT EXISTS(
                    SELECT 1 FROM entity_metadata_refs
                    WHERE server_id = ?1 AND image_id = ?2
                )",
                params![cand.server_id, cand.image_id],
                |r| r.get(0),
            )?;
        let local_still_used = match cand.entity_type.as_str() {
            "artist" => tx.query_row(
                "SELECT EXISTS(
                    SELECT 1 FROM local_tracks
                    WHERE lower(artist_name) = lower(?1) OR lower(album_artist_name) = lower(?1)
                )",
                params![cand.name],
                |r| r.get(0),
            )?,
            "album" => tx.query_row(
                "SELECT EXISTS(
                    SELECT 1 FROM local_tracks
                    WHERE lower(album_name) = lower(?1)
                      AND (lower(album_artist_name) = lower(?2) OR ?2 = '')
                )",
                params![cand.name, cand.artist],
                |r| r.get(0),
            )?,
            "song" => tx.query_row(
                "SELECT EXISTS(
                    SELECT 1 FROM local_tracks
                    WHERE lower(title) = lower(?1)
                      AND (lower(artist_name) = lower(?2) OR ?2 = '')
                )",
                params![cand.name, cand.artist],
                |r| r.get(0),
            )?,
            _ => false,
        };

        if (!ref_exists && !local_still_used) || (!cand.image_id.is_empty() && !image_still_used) {
            orphans.push(cand);
        }
    }
    Ok(orphans)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{LyricsBinding, LyricsCacheEntry, Scope, ServerLyricsCacheEntry};
    use serde_json::json;

    #[test]
    fn reconcile_clears_stale_song_lyrics_and_keeps_shared_artist_refs() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(&dir.path().join("hibiki.sqlite")).unwrap();

        let initial = vec![
            EntityMetadataRef {
                server_id: "s1".into(),
                entity_type: "song".into(),
                entity_id: "tr1".into(),
                name: "Wrong Song".into(),
                artist: "Wrong Artist".into(),
                album: "Wrong Album".into(),
                image_id: "img-old".into(),
            },
            EntityMetadataRef {
                server_id: "s1".into(),
                entity_type: "artist".into(),
                entity_id: "ar-shared".into(),
                name: "Shared".into(),
                artist: String::new(),
                album: String::new(),
                image_id: String::new(),
            },
            EntityMetadataRef {
                server_id: "s1".into(),
                entity_type: "artist".into(),
                entity_id: "ar-other".into(),
                name: "Shared".into(),
                artist: String::new(),
                album: String::new(),
                image_id: String::new(),
            },
        ];
        assert!(store
            .reconcile_entity_refs(&initial, 100)
            .unwrap()
            .is_empty());

        let scope = Scope {
            server_id: "s1".into(),
            account_id: "u1".into(),
            song_id: "tr1".into(),
            media_version: "size:100".into(),
        };
        store
            .put_lyrics_cache(
                &scope,
                &LyricsCacheEntry {
                    fetched_at: 1,
                    expires_at: i64::MAX,
                    cascade_failures: 0,
                    payload: json!({ "result": null }),
                },
            )
            .unwrap();
        store
            .put_server_lyrics_cache(
                &ServerLyricsCacheEntry {
                    server_id: "s1".into(),
                    account_id: "u1".into(),
                    song_id: "tr1".into(),
                    media_revision: "rev1".into(),
                    has_lyrics: true,
                    payload_json: "{}".into(),
                    fetched_at: 1,
                    accessed_at: 1,
                    expires_at: i64::MAX,
                },
                1,
            )
            .unwrap();

        let updated = vec![
            EntityMetadataRef {
                server_id: "s1".into(),
                entity_type: "song".into(),
                entity_id: "tr1".into(),
                name: "Right Song".into(),
                artist: "Right Artist".into(),
                album: "Right Album".into(),
                image_id: "img-new".into(),
            },
            EntityMetadataRef {
                server_id: "s1".into(),
                entity_type: "artist".into(),
                entity_id: "ar-shared".into(),
                name: "Renamed".into(),
                artist: String::new(),
                album: String::new(),
                image_id: String::new(),
            },
        ];
        let orphans = store.reconcile_entity_refs(&updated, 200).unwrap();
        assert!(orphans.iter().any(|o| o.name == "Wrong Song"));
        assert!(!orphans.iter().any(|o| o.name == "Shared"));
        assert!(store.lyrics_cache(&scope, 200).unwrap().is_none());
        assert!(store
            .get_server_lyrics_cache("s1", "u1", "tr1", "rev1", 200)
            .unwrap()
            .is_none());
    }

    #[test]
    fn purge_server_store_data_removes_only_target_server() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(&dir.path().join("hibiki.sqlite")).unwrap();

        store
            .reconcile_entity_refs(
                &[
                    EntityMetadataRef {
                        server_id: "s1".into(),
                        entity_type: "artist".into(),
                        entity_id: "a1".into(),
                        name: "OnlyInS1".into(),
                        artist: String::new(),
                        album: String::new(),
                        image_id: "img1".into(),
                    },
                    EntityMetadataRef {
                        server_id: "s2".into(),
                        entity_type: "artist".into(),
                        entity_id: "a2".into(),
                        name: "KeepInS2".into(),
                        artist: String::new(),
                        album: String::new(),
                        image_id: "img2".into(),
                    },
                ],
                100,
            )
            .unwrap();
        store
            .put_lyrics_binding(
                &Scope {
                    server_id: "s1".into(),
                    account_id: "u1".into(),
                    song_id: "tr1".into(),
                    media_version: "size:1".into(),
                },
                &LyricsBinding {
                    selection: Some(json!({ "id": "x" })),
                    offset_ms: Some(10.0),
                },
            )
            .unwrap();
        store
            .put_lyrics_binding(
                &Scope {
                    server_id: "s2".into(),
                    account_id: "u1".into(),
                    song_id: "tr2".into(),
                    media_version: "size:2".into(),
                },
                &LyricsBinding {
                    selection: Some(json!({ "id": "y" })),
                    offset_ms: None,
                },
            )
            .unwrap();
        store
            .put_waveform_peaks("s1:tr1:size:1", &[1u8; 256], 100)
            .unwrap();
        store
            .put_waveform_peaks("s2:tr2:size:2", &[2u8; 256], 100)
            .unwrap();

        let orphans = store.purge_server_store_data("s1").unwrap();
        assert_eq!(orphans.len(), 1);
        assert_eq!(orphans[0].name, "OnlyInS1");
        assert!(store.waveform_peaks("s1:tr1:size:1").unwrap().is_none());
        assert!(store.waveform_peaks("s2:tr2:size:2").unwrap().is_some());
        let kept = store.lyrics_bindings(0, 10).unwrap();
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].0.server_id, "s2");
    }
}
