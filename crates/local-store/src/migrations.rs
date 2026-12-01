use crate::StoreError;
use rusqlite::backup::Backup;
use rusqlite::Connection;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Append only. The position of a script defines the schema version it produces.
const MIGRATIONS: &[&str] = &[
    "
    CREATE TABLE lyrics_cache (
        server_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        song_id TEXT NOT NULL,
        media_version TEXT NOT NULL,
        fetched_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        cascade_failures INTEGER NOT NULL,
        payload TEXT NOT NULL,
        PRIMARY KEY (server_id, account_id, song_id)
    );
    CREATE INDEX lyrics_cache_fetched_at ON lyrics_cache (fetched_at);
    CREATE TABLE lyrics_bindings (
        server_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        song_id TEXT NOT NULL,
        media_version TEXT NOT NULL,
        selection TEXT,
        offset_ms REAL,
        PRIMARY KEY (server_id, account_id, song_id)
    );
",
    "
    CREATE TABLE waveform_peaks (
        cache_key TEXT PRIMARY KEY,
        peaks BLOB NOT NULL,
        updated_at INTEGER NOT NULL
    );
    CREATE INDEX waveform_peaks_updated_at ON waveform_peaks (updated_at);
",
];

pub(crate) fn run(connection: &mut Connection, path: &Path) -> Result<(), StoreError> {
    apply(connection, path, MIGRATIONS)
}

pub(crate) fn apply(
    connection: &mut Connection,
    path: &Path,
    migrations: &[&str],
) -> Result<(), StoreError> {
    let current: u32 = connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
    let latest = migrations.len() as u32;
    if current > latest {
        return Err(StoreError::NewerSchema(current));
    }
    if current == latest {
        return Ok(());
    }
    if current > 0 {
        back_up(connection, &backup_path(path, current))?;
    }
    let transaction = connection.transaction()?;
    for script in &migrations[current as usize..] {
        transaction.execute_batch(script)?;
    }
    transaction.pragma_update(None, "user_version", latest)?;
    transaction.commit()?;
    Ok(())
}

pub(crate) fn backup_path(path: &Path, version: u32) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(format!(".v{version}.bak"));
    path.with_file_name(name)
}

fn back_up(connection: &Connection, destination: &Path) -> Result<(), StoreError> {
    let mut target = Connection::open(destination)?;
    Backup::new(connection, &mut target)?.run_to_completion(256, Duration::ZERO, None)?;
    Ok(())
}
