use super::{Item2VecEmbeddingRecord, QuantizedVector, TrackEmbeddingRecord};
use crate::local_library::check_non_empty;
use crate::{Store, StoreError};
use rusqlite::{params, OptionalExtension};
use std::collections::HashMap;

fn validate_embedding(
    library_id: &str,
    track_id: &str,
    model_version: &str,
    vector: &QuantizedVector,
) -> Result<(), StoreError> {
    check_non_empty(library_id, "library_id is required")?;
    check_non_empty(track_id, "track_id is required")?;
    check_non_empty(model_version, "model_version is required")?;
    if vector.values.is_empty() || !vector.scale.is_finite() || vector.scale <= 0.0 {
        return Err(StoreError::InvalidInput("invalid quantized vector"));
    }
    Ok(())
}

impl Store {
    pub fn upsert_track_embedding(
        &mut self,
        record: &TrackEmbeddingRecord,
    ) -> Result<(), StoreError> {
        self.upsert_track_embeddings_batch(std::slice::from_ref(record))
    }

    pub fn upsert_track_embeddings_batch(
        &mut self,
        records: &[TrackEmbeddingRecord],
    ) -> Result<(), StoreError> {
        if records.is_empty() {
            return Ok(());
        }
        let tx = self.connection.transaction()?;
        {
            let mut stmt = tx.prepare_cached(
                "INSERT INTO track_embeddings (
                    library_id, track_id, model_version, file_fingerprint,
                    dim, scale, vec_i8, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT(library_id, track_id, model_version) DO UPDATE SET
                    file_fingerprint = excluded.file_fingerprint,
                    dim = excluded.dim,
                    scale = excluded.scale,
                    vec_i8 = excluded.vec_i8,
                    updated_at = excluded.updated_at",
            )?;
            for r in records {
                validate_embedding(&r.library_id, &r.track_id, &r.model_version, &r.vector)?;
                stmt.execute(params![
                    r.library_id,
                    r.track_id,
                    r.model_version,
                    r.file_fingerprint,
                    r.vector.dim() as i64,
                    f64::from(r.vector.scale),
                    r.vector.to_blob(),
                    r.updated_at,
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn get_track_embedding(
        &self,
        library_id: &str,
        track_id: &str,
        model_version: &str,
    ) -> Result<Option<TrackEmbeddingRecord>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        check_non_empty(track_id, "track_id is required")?;
        check_non_empty(model_version, "model_version is required")?;
        let row = self
            .connection
            .query_row(
                "SELECT file_fingerprint, dim, scale, vec_i8, updated_at
                 FROM track_embeddings
                 WHERE library_id = ?1 AND track_id = ?2 AND model_version = ?3",
                params![library_id, track_id, model_version],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, f64>(2)?,
                        row.get::<_, Vec<u8>>(3)?,
                        row.get::<_, i64>(4)?,
                    ))
                },
            )
            .optional()?;
        match row {
            Some((file_fingerprint, dim, scale, blob, updated_at)) => {
                Ok(Some(TrackEmbeddingRecord {
                    library_id: library_id.to_string(),
                    track_id: track_id.to_string(),
                    model_version: model_version.to_string(),
                    file_fingerprint,
                    vector: QuantizedVector::from_row(dim, scale, blob)?,
                    updated_at,
                }))
            }
            None => Ok(None),
        }
    }

    pub fn list_track_embeddings(
        &self,
        library_id: &str,
        model_version: &str,
    ) -> Result<Vec<TrackEmbeddingRecord>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        check_non_empty(model_version, "model_version is required")?;
        let mut stmt = self.connection.prepare(
            "SELECT track_id, file_fingerprint, dim, scale, vec_i8, updated_at
             FROM track_embeddings
             WHERE library_id = ?1 AND model_version = ?2",
        )?;
        let rows = stmt.query_map(params![library_id, model_version], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, f64>(3)?,
                row.get::<_, Vec<u8>>(4)?,
                row.get::<_, i64>(5)?,
            ))
        })?;
        let mut out = Vec::new();
        for row in rows {
            let (track_id, file_fingerprint, dim, scale, blob, updated_at) = row?;
            out.push(TrackEmbeddingRecord {
                library_id: library_id.to_string(),
                track_id,
                model_version: model_version.to_string(),
                file_fingerprint,
                vector: QuantizedVector::from_row(dim, scale, blob)?,
                updated_at,
            });
        }
        Ok(out)
    }

    pub fn track_embedding_fingerprints(
        &self,
        library_id: &str,
        model_version: &str,
    ) -> Result<HashMap<String, String>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        check_non_empty(model_version, "model_version is required")?;
        let mut stmt = self.connection.prepare(
            "SELECT track_id, file_fingerprint
             FROM track_embeddings
             WHERE library_id = ?1 AND model_version = ?2",
        )?;
        let rows = stmt.query_map(params![library_id, model_version], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        let mut map = HashMap::new();
        for row in rows {
            let (track_id, fp) = row?;
            map.insert(track_id, fp);
        }
        Ok(map)
    }

    pub fn delete_track_embeddings(
        &mut self,
        library_id: &str,
        track_ids: &[String],
    ) -> Result<usize, StoreError> {
        self.delete_by_track_ids(
            library_id,
            track_ids,
            &["DELETE FROM track_embeddings WHERE library_id = ?1 AND track_id = ?2"],
        )
    }

    pub fn upsert_item2vec_embeddings_batch(
        &mut self,
        records: &[Item2VecEmbeddingRecord],
    ) -> Result<(), StoreError> {
        if records.is_empty() {
            return Ok(());
        }
        let tx = self.connection.transaction()?;
        {
            let mut stmt = tx.prepare_cached(
                "INSERT INTO item2vec_embeddings (
                    library_id, track_id, model_version, dim, scale, vec_i8, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT(library_id, track_id) DO UPDATE SET
                    model_version = excluded.model_version,
                    dim = excluded.dim,
                    scale = excluded.scale,
                    vec_i8 = excluded.vec_i8,
                    updated_at = excluded.updated_at",
            )?;
            for r in records {
                validate_embedding(&r.library_id, &r.track_id, &r.model_version, &r.vector)?;
                stmt.execute(params![
                    r.library_id,
                    r.track_id,
                    r.model_version,
                    r.vector.dim() as i64,
                    f64::from(r.vector.scale),
                    r.vector.to_blob(),
                    r.updated_at,
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    /// Atomically replaces all Item2Vec embeddings for a library.
    pub fn replace_item2vec_embeddings(
        &mut self,
        library_id: &str,
        records: &[Item2VecEmbeddingRecord],
    ) -> Result<(), StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let tx = self.connection.transaction()?;
        tx.execute(
            "DELETE FROM item2vec_embeddings WHERE library_id = ?1",
            params![library_id],
        )?;
        {
            let mut stmt = tx.prepare_cached(
                "INSERT INTO item2vec_embeddings (
                    library_id, track_id, model_version, dim, scale, vec_i8, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            )?;
            for r in records {
                validate_embedding(&r.library_id, &r.track_id, &r.model_version, &r.vector)?;
                stmt.execute(params![
                    library_id,
                    r.track_id,
                    r.model_version,
                    r.vector.dim() as i64,
                    f64::from(r.vector.scale),
                    r.vector.to_blob(),
                    r.updated_at,
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn list_item2vec_embeddings(
        &self,
        library_id: &str,
    ) -> Result<Vec<Item2VecEmbeddingRecord>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let mut stmt = self.connection.prepare(
            "SELECT track_id, model_version, dim, scale, vec_i8, updated_at
             FROM item2vec_embeddings WHERE library_id = ?1",
        )?;
        let rows = stmt.query_map(params![library_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, f64>(3)?,
                row.get::<_, Vec<u8>>(4)?,
                row.get::<_, i64>(5)?,
            ))
        })?;
        let mut out = Vec::new();
        for row in rows {
            let (track_id, model_version, dim, scale, blob, updated_at) = row?;
            out.push(Item2VecEmbeddingRecord {
                library_id: library_id.to_string(),
                track_id,
                model_version,
                vector: QuantizedVector::from_row(dim, scale, blob)?,
                updated_at,
            });
        }
        Ok(out)
    }
}
