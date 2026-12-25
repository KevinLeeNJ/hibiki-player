use super::{
    GenreCount, SubGenreScore, TrackClassification, CLASSIFICATION_SOURCE_MODEL,
    CLASSIFICATION_SOURCE_USER,
};
use crate::local_library::check_non_empty;
use crate::{Store, StoreError};
use rusqlite::{params, OptionalExtension};

const SELECT_COLS: &str = "track_id, model_version, primary_genre, primary_score,
                           sub_genres_json, language, language_source, source, is_locked, updated_at";

fn row_to_classification(
    library_id: &str,
    row: &rusqlite::Row<'_>,
) -> Result<TrackClassification, StoreError> {
    let sub_json: String = row.get(4)?;
    let sub_genres: Vec<SubGenreScore> = serde_json::from_str(&sub_json)?;
    Ok(TrackClassification {
        library_id: library_id.to_string(),
        track_id: row.get(0)?,
        model_version: row.get(1)?,
        primary_genre: row.get(2)?,
        primary_score: row.get::<_, f64>(3)? as f32,
        sub_genres,
        language: row.get(5)?,
        language_source: row.get(6)?,
        source: row.get(7)?,
        is_locked: row.get::<_, i64>(8)? != 0,
        updated_at: row.get(9)?,
    })
}

impl Store {
    pub fn upsert_track_classification(
        &mut self,
        item: &TrackClassification,
    ) -> Result<(), StoreError> {
        self.upsert_track_classifications_batch(std::slice::from_ref(item))
    }

    /// Upserts model-generated classifications, preserving any row where `is_locked = 1`.
    pub fn upsert_track_classifications_batch(
        &mut self,
        items: &[TrackClassification],
    ) -> Result<(), StoreError> {
        if items.is_empty() {
            return Ok(());
        }
        let tx = self.connection.transaction()?;
        {
            let mut stmt = tx.prepare_cached(
                "INSERT INTO track_classifications (
                    library_id, track_id, model_version, primary_genre, primary_score,
                    sub_genres_json, language, language_source, source, is_locked, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
                 ON CONFLICT(library_id, track_id) DO UPDATE SET
                    model_version = excluded.model_version,
                    primary_genre = excluded.primary_genre,
                    primary_score = excluded.primary_score,
                    sub_genres_json = excluded.sub_genres_json,
                    language = excluded.language,
                    language_source = excluded.language_source,
                    source = excluded.source,
                    is_locked = excluded.is_locked,
                    updated_at = excluded.updated_at
                 WHERE track_classifications.is_locked = 0 OR excluded.is_locked = 1",
            )?;
            for item in items {
                check_non_empty(&item.library_id, "library_id is required")?;
                check_non_empty(&item.track_id, "track_id is required")?;
                check_non_empty(&item.model_version, "model_version is required")?;
                if item.primary_genre.trim().is_empty() && item.language.is_none() {
                    return Err(StoreError::InvalidInput(
                        "primary_genre or language is required",
                    ));
                }
                let sub_json = serde_json::to_string(&item.sub_genres)?;
                let source = if item.source.trim().is_empty() {
                    CLASSIFICATION_SOURCE_MODEL
                } else {
                    item.source.as_str()
                };
                stmt.execute(params![
                    item.library_id,
                    item.track_id,
                    item.model_version,
                    item.primary_genre,
                    f64::from(item.primary_score),
                    sub_json,
                    item.language,
                    item.language_source,
                    source,
                    if item.is_locked { 1_i64 } else { 0_i64 },
                    item.updated_at,
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    /// Sets manual, locked (`source = 'user'`, `is_locked = 1`) genres for one or more tracks.
    pub fn set_manual_track_classifications(
        &mut self,
        library_id: &str,
        track_ids: &[String],
        primary_genre: &str,
        secondary_genre: Option<&str>,
        updated_at: i64,
    ) -> Result<usize, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        check_non_empty(primary_genre, "primary_genre is required")?;
        if track_ids.is_empty() {
            return Ok(0);
        }
        let sub_genres: Vec<SubGenreScore> = secondary_genre
            .map(str::trim)
            .filter(|s| !s.is_empty() && *s != primary_genre)
            .map(|id| {
                vec![SubGenreScore {
                    id: id.to_string(),
                    score: 1.0,
                }]
            })
            .unwrap_or_default();
        let sub_json = serde_json::to_string(&sub_genres)?;
        let tx = self.connection.transaction()?;
        let mut count = 0usize;
        {
            let mut stmt = tx.prepare_cached(
                "INSERT INTO track_classifications (
                    library_id, track_id, model_version, primary_genre, primary_score,
                    sub_genres_json, language, language_source, source, is_locked, updated_at
                 ) VALUES (?1, ?2, 'manual', ?3, 1.0, ?4, NULL, NULL, ?5, 1, ?6)
                 ON CONFLICT(library_id, track_id) DO UPDATE SET
                    model_version = 'manual',
                    primary_genre = excluded.primary_genre,
                    primary_score = 1.0,
                    sub_genres_json = excluded.sub_genres_json,
                    source = excluded.source,
                    is_locked = 1,
                    updated_at = excluded.updated_at",
            )?;
            for tid in track_ids {
                if tid.trim().is_empty() {
                    continue;
                }
                count += stmt.execute(params![
                    library_id,
                    tid,
                    primary_genre,
                    sub_json,
                    CLASSIFICATION_SOURCE_USER,
                    updated_at,
                ])?;
            }
        }
        tx.commit()?;
        Ok(count)
    }

    /// Removes manual locks so tracks can be reclassified automatically by the model.
    pub fn clear_manual_track_classifications(
        &mut self,
        library_id: &str,
        track_ids: &[String],
    ) -> Result<usize, StoreError> {
        self.delete_by_track_ids(
            library_id,
            track_ids,
            &["DELETE FROM track_classifications WHERE library_id = ?1 AND track_id = ?2 AND is_locked = 1"],
        )
    }

    pub fn get_track_classification(
        &self,
        library_id: &str,
        track_id: &str,
    ) -> Result<Option<TrackClassification>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        check_non_empty(track_id, "track_id is required")?;
        let sql = format!(
            "SELECT {SELECT_COLS} FROM track_classifications WHERE library_id = ?1 AND track_id = ?2"
        );
        self.connection
            .query_row(&sql, params![library_id, track_id], |row| {
                Ok(row_to_classification(library_id, row))
            })
            .optional()?
            .transpose()
    }

    pub fn list_track_classifications(
        &self,
        library_id: &str,
    ) -> Result<Vec<TrackClassification>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let sql = format!("SELECT {SELECT_COLS} FROM track_classifications WHERE library_id = ?1");
        let mut stmt = self.connection.prepare(&sql)?;
        let mut rows = stmt.query(params![library_id])?;
        let mut out = Vec::new();
        while let Some(row) = rows.next()? {
            out.push(row_to_classification(library_id, row)?);
        }
        Ok(out)
    }

    /// Aggregates primary genre track counts for a library, ordered descending by count.
    pub fn aggregate_classification_genres(
        &self,
        library_id: &str,
    ) -> Result<Vec<GenreCount>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let mut stmt = self.connection.prepare(
            "SELECT primary_genre, COUNT(*) AS cnt
             FROM track_classifications
             WHERE library_id = ?1 AND primary_genre <> ''
             GROUP BY primary_genre
             ORDER BY cnt DESC, primary_genre ASC",
        )?;
        let rows = stmt.query_map(params![library_id], |row| {
            Ok(GenreCount {
                genre_id: row.get(0)?,
                track_count: row.get::<_, i64>(1)? as usize,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(StoreError::from)
    }

    pub fn delete_track_classifications(
        &mut self,
        library_id: &str,
        track_ids: &[String],
    ) -> Result<usize, StoreError> {
        self.delete_by_track_ids(
            library_id,
            track_ids,
            &["DELETE FROM track_classifications WHERE library_id = ?1 AND track_id = ?2"],
        )
    }

    /// Deletes only unlocked (`is_locked = 0`) classifications during model rebuilds.
    pub fn delete_unlocked_track_classifications(
        &mut self,
        library_id: &str,
        track_ids: &[String],
    ) -> Result<usize, StoreError> {
        self.delete_by_track_ids(
            library_id,
            track_ids,
            &["DELETE FROM track_classifications WHERE library_id = ?1 AND track_id = ?2 AND is_locked = 0"],
        )
    }
}
