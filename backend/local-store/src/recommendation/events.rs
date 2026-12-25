use super::{PlaybackEvent, PlaybackEventType, TrackPlaybackStats};
use crate::local_library::check_non_empty;
use crate::{Store, StoreError};
use rusqlite::params;
use std::collections::{BTreeMap, HashMap};

pub const PLAYBACK_EVENT_RETENTION_DAYS: i64 = 180;
pub const PLAYBACK_EVENT_MAX_ROWS: usize = 20_000;
pub const SESSION_GAP_MS: i64 = 30 * 60 * 1000;
const MS_PER_DAY: i64 = 24 * 60 * 60 * 1000;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlaybackEventInput<'a> {
    pub library_id: &'a str,
    pub session_id: &'a str,
    pub track_id: &'a str,
    pub played_ms: i64,
    pub duration_ms: i64,
    pub event_type: PlaybackEventType,
    pub created_at: i64,
}

impl Store {
    pub fn append_playback_event(
        &mut self,
        event: &PlaybackEventInput<'_>,
    ) -> Result<i64, StoreError> {
        check_non_empty(event.library_id, "library_id is required")?;
        check_non_empty(event.session_id, "session_id is required")?;
        check_non_empty(event.track_id, "track_id is required")?;
        if event.played_ms < 0 || event.duration_ms < 0 {
            return Err(StoreError::InvalidInput("durations must be non-negative"));
        }
        self.connection.execute(
            "INSERT INTO playback_events (
                library_id, session_id, track_id, played_ms, duration_ms, event_type, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                event.library_id,
                event.session_id,
                event.track_id,
                event.played_ms,
                event.duration_ms,
                event.event_type.as_str(),
                event.created_at,
            ],
        )?;
        Ok(self.connection.last_insert_rowid())
    }

    /// Prunes playback events older than `PLAYBACK_EVENT_RETENTION_DAYS` and keeps at most
    /// `PLAYBACK_EVENT_MAX_ROWS` most recent rows per library.
    pub fn prune_playback_events(
        &mut self,
        library_id: &str,
        now_ms: i64,
    ) -> Result<usize, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let cutoff = now_ms.saturating_sub(PLAYBACK_EVENT_RETENTION_DAYS * MS_PER_DAY);
        let tx = self.connection.transaction()?;
        let mut removed = tx.execute(
            "DELETE FROM playback_events WHERE library_id = ?1 AND created_at < ?2",
            params![library_id, cutoff],
        )?;
        removed += tx.execute(
            "DELETE FROM playback_events
             WHERE library_id = ?1 AND id NOT IN (
                 SELECT id FROM playback_events
                 WHERE library_id = ?1
                 ORDER BY created_at DESC, id DESC
                 LIMIT ?2
             )",
            params![library_id, PLAYBACK_EVENT_MAX_ROWS as i64],
        )?;
        tx.commit()?;
        Ok(removed)
    }

    pub fn list_playback_events(
        &self,
        library_id: &str,
        since_ms: i64,
    ) -> Result<Vec<PlaybackEvent>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let mut stmt = self.connection.prepare(
            "SELECT id, session_id, track_id, played_ms, duration_ms, event_type, created_at
             FROM playback_events
             WHERE library_id = ?1 AND created_at >= ?2
             ORDER BY created_at ASC, id ASC",
        )?;
        let rows = stmt.query_map(params![library_id, since_ms], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, i64>(6)?,
            ))
        })?;
        let mut out = Vec::new();
        for row in rows {
            let (id, session_id, track_id, played_ms, duration_ms, et, created_at) = row?;
            out.push(PlaybackEvent {
                id,
                library_id: library_id.to_string(),
                session_id,
                track_id,
                played_ms,
                duration_ms,
                event_type: PlaybackEventType::parse(&et)?,
                created_at,
            });
        }
        Ok(out)
    }

    /// Aggregates per-track playback statistics for events at or after `since_ms`.
    pub fn track_playback_stats(
        &self,
        library_id: &str,
        since_ms: i64,
    ) -> Result<HashMap<String, TrackPlaybackStats>, StoreError> {
        let events = self.list_playback_events(library_id, since_ms)?;
        let mut stats: HashMap<String, TrackPlaybackStats> = HashMap::new();
        for event in events {
            let entry = stats.entry(event.track_id).or_default();
            entry.recent_played_at = Some(
                entry
                    .recent_played_at
                    .map_or(event.created_at, |prev| prev.max(event.created_at)),
            );
            match event.event_type {
                PlaybackEventType::Complete => {
                    entry.complete_count += 1;
                    entry.recent_skip_early_streak = 0;
                }
                PlaybackEventType::Repeat => {
                    entry.repeat_count += 1;
                    entry.recent_skip_early_streak = 0;
                }
                PlaybackEventType::SkipEarly => {
                    entry.skip_early_count += 1;
                    entry.recent_skip_early_streak += 1;
                    entry.last_skip_early_at = Some(
                        entry
                            .last_skip_early_at
                            .map_or(event.created_at, |prev| prev.max(event.created_at)),
                    );
                }
                PlaybackEventType::Skip => {
                    entry.skip_count += 1;
                }
            }
        }
        Ok(stats)
    }

    /// Extracts session-grouped positive (`complete` | `repeat`) track sequences for Item2Vec.
    /// `skip_early` and `skip` events are strictly excluded from positive sequences.
    pub fn playback_positive_sequences(
        &self,
        library_id: &str,
        min_len: usize,
    ) -> Result<Vec<Vec<String>>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let mut stmt = self.connection.prepare(
            "SELECT session_id, track_id, event_type
             FROM playback_events
             WHERE library_id = ?1 AND event_type IN ('complete', 'repeat')
             ORDER BY session_id ASC, created_at ASC, id ASC",
        )?;
        let rows = stmt.query_map(params![library_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })?;
        let mut groups: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for row in rows {
            let (session_id, track_id, event_type) = row?;
            if PlaybackEventType::parse(&event_type)?.is_positive() {
                groups.entry(session_id).or_default().push(track_id);
            }
        }
        Ok(groups
            .into_values()
            .filter(|seq| seq.len() >= min_len)
            .collect())
    }

    pub fn count_positive_events_since(
        &self,
        library_id: &str,
        since_ms: i64,
    ) -> Result<i64, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let count: i64 = self.connection.query_row(
            "SELECT COUNT(*) FROM playback_events
             WHERE library_id = ?1
               AND event_type IN ('complete', 'repeat')
               AND created_at >= ?2",
            params![library_id, since_ms],
            |row| row.get(0),
        )?;
        Ok(count)
    }

    /// Extracts ordered track ID sequences from `local_playlist_tracks` for Item2Vec co-occurrence.
    pub fn playlist_track_sequences(
        &self,
        library_id: &str,
    ) -> Result<Vec<Vec<String>>, StoreError> {
        check_non_empty(library_id, "library_id is required")?;
        let mut stmt = self.connection.prepare(
            "SELECT pt.playlist_id, pt.track_id
             FROM local_playlist_tracks pt
             INNER JOIN local_playlists p ON p.id = pt.playlist_id
             WHERE p.library_id = ?1
             ORDER BY pt.playlist_id ASC, pt.position ASC",
        )?;
        let rows = stmt.query_map(params![library_id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        let mut groups: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for row in rows {
            let (playlist_id, track_id) = row?;
            groups.entry(playlist_id).or_default().push(track_id);
        }
        Ok(groups.into_values().filter(|s| s.len() >= 2).collect())
    }
}
