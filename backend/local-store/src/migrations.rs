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
    "
    CREATE TABLE local_libraries (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    );
    CREATE TABLE local_folders (
        id TEXT PRIMARY KEY,
        library_id TEXT NOT NULL,
        path TEXT NOT NULL,
        name TEXT NOT NULL,
        UNIQUE(library_id, path),
        FOREIGN KEY(library_id) REFERENCES local_libraries(id) ON DELETE CASCADE
    );
    CREATE TABLE local_tracks (
        id TEXT PRIMARY KEY,
        library_id TEXT NOT NULL,
        folder_id TEXT NOT NULL,
        path TEXT NOT NULL,
        rel_dir TEXT NOT NULL,
        file_name TEXT NOT NULL,
        mtime_ms INTEGER NOT NULL,
        size_bytes INTEGER NOT NULL,
        title TEXT NOT NULL,
        sort_title TEXT NOT NULL,
        album_id TEXT NOT NULL,
        album_name TEXT NOT NULL,
        album_sort_name TEXT NOT NULL,
        artist_id TEXT NOT NULL,
        artist_name TEXT NOT NULL,
        album_artist_id TEXT NOT NULL,
        album_artist_name TEXT NOT NULL,
        genre TEXT,
        genres_json TEXT NOT NULL,
        year INTEGER,
        release_date TEXT,
        track_number INTEGER NOT NULL,
        disc_number INTEGER NOT NULL,
        disc_subtitle TEXT,
        duration_ms INTEGER NOT NULL,
        bit_rate INTEGER NOT NULL,
        sample_rate INTEGER,
        bit_depth INTEGER,
        channels INTEGER,
        codec TEXT,
        container TEXT,
        bpm INTEGER,
        comment TEXT,
        compilation INTEGER NOT NULL DEFAULT 0,
        rg_track_gain REAL,
        rg_track_peak REAL,
        rg_album_gain REAL,
        rg_album_peak REAL,
        lyrics TEXT,
        cover_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(library_id, path),
        FOREIGN KEY(library_id) REFERENCES local_libraries(id) ON DELETE CASCADE
    );
    CREATE INDEX local_tracks_lib_album ON local_tracks (library_id, album_id);
    CREATE INDEX local_tracks_lib_album_artist ON local_tracks (library_id, album_artist_id);
    CREATE INDEX local_tracks_lib_artist ON local_tracks (library_id, artist_id);
    CREATE INDEX local_tracks_lib_folder_dir ON local_tracks (library_id, folder_id, rel_dir);
    CREATE INDEX local_tracks_lib_title ON local_tracks (library_id, title);
    CREATE INDEX local_tracks_lib_album_name ON local_tracks (library_id, album_name);
    CREATE TABLE local_covers (
        cover_id TEXT PRIMARY KEY,
        mime_type TEXT NOT NULL,
        data BLOB NOT NULL
    );
    CREATE TABLE local_user_data (
        library_id TEXT NOT NULL,
        item_type TEXT NOT NULL,
        item_id TEXT NOT NULL,
        favorite INTEGER NOT NULL DEFAULT 0,
        starred_at INTEGER,
        rating INTEGER,
        rated_at INTEGER,
        play_count INTEGER NOT NULL DEFAULT 0,
        last_played_at INTEGER,
        PRIMARY KEY (library_id, item_type, item_id)
    );
    CREATE TABLE local_playlists (
        id TEXT PRIMARY KEY,
        library_id TEXT NOT NULL,
        name TEXT NOT NULL,
        comment TEXT,
        public INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY(library_id) REFERENCES local_libraries(id) ON DELETE CASCADE
    );
    CREATE TABLE local_playlist_tracks (
        playlist_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        track_id TEXT NOT NULL,
        PRIMARY KEY (playlist_id, position),
        FOREIGN KEY(playlist_id) REFERENCES local_playlists(id) ON DELETE CASCADE
    );
    CREATE TABLE local_play_queue (
        library_id TEXT PRIMARY KEY,
        current_index INTEGER NOT NULL,
        position_ms INTEGER NOT NULL,
        track_ids_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY(library_id) REFERENCES local_libraries(id) ON DELETE CASCADE
    );
",
    "
    CREATE TABLE local_dir_cache (
        library_id TEXT NOT NULL,
        folder_id TEXT NOT NULL,
        dir_path TEXT NOT NULL,
        mtime_ms INTEGER NOT NULL,
        file_count INTEGER NOT NULL,
        scanned_at INTEGER NOT NULL,
        PRIMARY KEY (library_id, dir_path),
        FOREIGN KEY(library_id) REFERENCES local_libraries(id) ON DELETE CASCADE
    );
    CREATE TABLE metadata_enrichment_cache (
        cache_key TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL,
        source_platform TEXT,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        fetched_at INTEGER NOT NULL,
        accessed_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
    );
    CREATE INDEX idx_metadata_cache_accessed ON metadata_enrichment_cache(accessed_at);
",
    "
    CREATE TABLE server_sync_state (
        server_id TEXT PRIMARY KEY,
        watermark TEXT NOT NULL,
        generation INTEGER NOT NULL DEFAULT 1,
        last_checked_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    );
    CREATE TABLE server_api_cache (
        server_id TEXT NOT NULL,
        cache_key TEXT NOT NULL,
        category TEXT NOT NULL,
        entity_id TEXT,
        generation INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        fetched_at INTEGER NOT NULL,
        accessed_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        PRIMARY KEY (server_id, cache_key)
    );
    CREATE INDEX idx_server_api_cache_accessed ON server_api_cache(accessed_at);
    CREATE INDEX idx_server_api_cache_category ON server_api_cache(server_id, category);
    CREATE TABLE server_lyrics_cache (
        server_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        song_id TEXT NOT NULL,
        media_revision TEXT NOT NULL,
        has_lyrics INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        fetched_at INTEGER NOT NULL,
        accessed_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        PRIMARY KEY (server_id, account_id, song_id)
    );
    CREATE INDEX idx_server_lyrics_cache_accessed ON server_lyrics_cache(accessed_at);
    CREATE TABLE remote_lyrics_id_cache (
        remote_source TEXT NOT NULL,
        remote_song_id TEXT NOT NULL,
        fetch_romanization INTEGER NOT NULL,
        fetch_translation INTEGER NOT NULL,
        payload TEXT NOT NULL,
        fetched_at INTEGER NOT NULL,
        accessed_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        PRIMARY KEY (remote_source, remote_song_id, fetch_romanization, fetch_translation)
    );
    CREATE INDEX idx_remote_lyrics_id_accessed ON remote_lyrics_id_cache(accessed_at);
",
    "
    CREATE TABLE entity_metadata_refs (
        server_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        name TEXT NOT NULL,
        artist TEXT NOT NULL,
        album TEXT NOT NULL,
        image_id TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (server_id, entity_type, entity_id)
    );
    CREATE INDEX idx_entity_refs_server ON entity_metadata_refs(server_id);
    CREATE INDEX idx_entity_refs_name ON entity_metadata_refs(entity_type, name);
",
    "
    CREATE TABLE user_sources (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        version TEXT NOT NULL DEFAULT '',
        author TEXT NOT NULL DEFAULT '',
        homepage TEXT NOT NULL DEFAULT '',
        content_hash TEXT UNIQUE NOT NULL,
        script_gzip BLOB NOT NULL,
        active INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    );
",
    "
    CREATE TABLE track_embeddings (
        library_id TEXT NOT NULL,
        track_id TEXT NOT NULL,
        model_version TEXT NOT NULL,
        file_fingerprint TEXT NOT NULL,
        dim INTEGER NOT NULL,
        scale REAL NOT NULL,
        vec_i8 BLOB NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (library_id, track_id, model_version)
    );
    CREATE INDEX idx_track_embeddings_model
        ON track_embeddings (library_id, model_version);
    CREATE TABLE item2vec_embeddings (
        library_id TEXT NOT NULL,
        track_id TEXT NOT NULL,
        model_version TEXT NOT NULL,
        dim INTEGER NOT NULL,
        scale REAL NOT NULL,
        vec_i8 BLOB NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (library_id, track_id)
    );
    CREATE TABLE track_classifications (
        library_id TEXT NOT NULL,
        track_id TEXT NOT NULL,
        model_version TEXT NOT NULL,
        primary_genre TEXT NOT NULL,
        primary_score REAL NOT NULL,
        sub_genres_json TEXT NOT NULL,
        language TEXT,
        language_source TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (library_id, track_id)
    );
    CREATE INDEX idx_track_classifications_genre
        ON track_classifications (library_id, primary_genre);
    CREATE INDEX idx_track_classifications_lang
        ON track_classifications (library_id, language);
    CREATE TABLE playback_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        library_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        track_id TEXT NOT NULL,
        played_ms INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        created_at INTEGER NOT NULL
    );
    CREATE INDEX idx_playback_events_lib_time
        ON playback_events (library_id, created_at);
    CREATE INDEX idx_playback_events_track
        ON playback_events (library_id, track_id, created_at);
",
    "
    CREATE TABLE remote_tracks (
        library_id TEXT NOT NULL,
        id TEXT NOT NULL,
        title TEXT NOT NULL,
        artist_id TEXT NOT NULL,
        artist_name TEXT NOT NULL,
        album_id TEXT NOT NULL,
        album_name TEXT NOT NULL,
        genres_json TEXT NOT NULL DEFAULT '[]',
        duration_ms INTEGER NOT NULL DEFAULT 0,
        bpm INTEGER,
        favorite INTEGER NOT NULL DEFAULT 0,
        rating INTEGER,
        play_count INTEGER NOT NULL DEFAULT 0,
        last_played_at INTEGER,
        fingerprint TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (library_id, id)
    );
    CREATE INDEX idx_remote_tracks_lib_album
        ON remote_tracks (library_id, album_id);
",
    "
    CREATE TABLE track_loudness_cache (
        cache_key TEXT PRIMARY KEY,
        track_gain_db REAL NOT NULL,
        track_peak REAL NOT NULL,
        updated_at INTEGER NOT NULL
    );
    CREATE INDEX track_loudness_cache_updated_at ON track_loudness_cache (updated_at);
",
    "
    ALTER TABLE track_classifications ADD COLUMN source TEXT NOT NULL DEFAULT 'model';
    ALTER TABLE track_classifications ADD COLUMN is_locked INTEGER NOT NULL DEFAULT 0;
    CREATE INDEX idx_track_classifications_locked
        ON track_classifications (library_id, is_locked);
",
    "
    DROP TABLE IF EXISTS user_sources;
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
