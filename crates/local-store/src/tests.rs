use super::*;
use rusqlite::Connection;
use serde_json::json;

fn scope(account: &str, song: &str) -> Scope {
    Scope {
        server_id: "server".into(),
        account_id: account.into(),
        song_id: song.into(),
        media_version: "v1".into(),
    }
}

fn entry(fetched_at: i64, text: &str) -> LyricsCacheEntry {
    LyricsCacheEntry {
        fetched_at,
        expires_at: fetched_at + 100,
        cascade_failures: 0,
        payload: json!({ "text": text }),
    }
}

fn open(directory: &tempfile::TempDir) -> Store {
    Store::open(&directory.path().join("曲库 data.sqlite3")).unwrap()
}

#[test]
fn cache_survives_reopen_and_is_isolated_by_account_media_version_and_expiry() {
    let directory = tempfile::tempdir().unwrap();
    let alice = scope("alice", "song");
    let expected = entry(10, "中文 👩‍👩‍👧 é");
    open(&directory)
        .put_lyrics_cache(&alice, &expected)
        .unwrap();

    let store = open(&directory);
    assert_eq!(store.lyrics_cache(&alice, 50).unwrap(), Some(expected));
    assert_eq!(store.lyrics_cache(&scope("bob", "song"), 50).unwrap(), None);
    assert_eq!(store.lyrics_cache(&alice, 110).unwrap(), None);
    let replaced = Scope {
        media_version: "v2".into(),
        ..alice
    };
    assert_eq!(store.lyrics_cache(&replaced, 50).unwrap(), None);
}

#[test]
fn cascade_failures_count_only_existing_entries_and_reset_on_rewrite() {
    let directory = tempfile::tempdir().unwrap();
    let mut store = open(&directory);
    let song = scope("alice", "song");
    store.record_cascade_failure(&song).unwrap();
    assert_eq!(store.lyrics_cache(&song, 0).unwrap(), None);
    store.put_lyrics_cache(&song, &entry(10, "line")).unwrap();
    store.record_cascade_failure(&song).unwrap();
    store.record_cascade_failure(&song).unwrap();
    let failures = |store: &Store| {
        let cached = store.lyrics_cache(&song, 20).unwrap().unwrap();
        cached.cascade_failures
    };
    assert_eq!(failures(&store), 2);
    store.put_lyrics_cache(&song, &entry(11, "word")).unwrap();
    assert_eq!(failures(&store), 0);
}

#[test]
fn eviction_keeps_the_newest_entries() {
    let directory = tempfile::tempdir().unwrap();
    let mut store = open(&directory);
    for index in 0..2001 {
        let song = scope("alice", &format!("song-{index}"));
        store.put_lyrics_cache(&song, &entry(index, "x")).unwrap();
    }
    assert!(store
        .lyrics_cache(&scope("alice", "song-0"), 0)
        .unwrap()
        .is_none());
    for index in [1, 2000] {
        let song = scope("alice", &format!("song-{index}"));
        assert!(store.lyrics_cache(&song, index).unwrap().is_some());
    }
}

#[test]
fn eviction_drops_expired_entries_before_newer_unexpired_entries() {
    let directory = tempfile::tempdir().unwrap();
    let mut store = open(&directory);
    let expired_newer = LyricsCacheEntry {
        fetched_at: 5_000,
        expires_at: 6_000,
        cascade_failures: 0,
        payload: json!({ "text": "expired" }),
    };
    store
        .put_lyrics_cache(&scope("alice", "expired-negative"), &expired_newer)
        .unwrap();

    for index in 0..1999 {
        let valid = LyricsCacheEntry {
            fetched_at: 1_000 + index,
            expires_at: 50_000,
            cascade_failures: 0,
            payload: json!({ "text": "valid" }),
        };
        store
            .put_lyrics_cache(&scope("alice", &format!("valid-{index}")), &valid)
            .unwrap();
    }

    // Inserting the 2001st entry at now = 20_000 must evict the expired entry (`fetched_at: 5_000`)
    // before the older unexpired entry (`valid-0`, `fetched_at: 1_000`).
    let newest = LyricsCacheEntry {
        fetched_at: 20_000,
        expires_at: 50_000,
        cascade_failures: 0,
        payload: json!({ "text": "newest" }),
    };
    store
        .put_lyrics_cache(&scope("alice", "newest"), &newest)
        .unwrap();

    assert!(store
        .lyrics_cache(&scope("alice", "expired-negative"), 0)
        .unwrap()
        .is_none());
    assert!(store
        .lyrics_cache(&scope("alice", "valid-0"), 20_000)
        .unwrap()
        .is_some());
}

#[test]
fn bindings_outlive_cache_clearing_and_follow_the_media_version() {
    let directory = tempfile::tempdir().unwrap();
    let mut store = open(&directory);
    let song = scope("alice", "song");
    let chosen = LyricsBinding {
        selection: Some(json!({ "id": "1", "source": "NetEase" })),
        offset_ms: Some(-120.5),
    };
    store.put_lyrics_cache(&song, &entry(10, "line")).unwrap();
    store.put_lyrics_binding(&song, &chosen).unwrap();
    store.clear_lyrics_cache().unwrap();
    assert_eq!(store.lyrics_cache(&song, 20).unwrap(), None);
    assert_eq!(store.lyrics_binding(&song).unwrap(), Some(chosen.clone()));
    let replaced = Scope {
        media_version: "v2".into(),
        ..song.clone()
    };
    assert_eq!(store.lyrics_binding(&replaced).unwrap(), None);
    assert_eq!(
        store.lyrics_bindings(0, 10).unwrap(),
        vec![(song.clone(), chosen)]
    );
    assert!(store.lyrics_bindings(1, 10).unwrap().is_empty());

    let cleared = LyricsBinding {
        selection: None,
        offset_ms: None,
    };
    store.put_lyrics_binding(&song, &cleared).unwrap();
    assert_eq!(store.lyrics_binding(&song).unwrap(), None);
}

#[test]
fn oversized_or_incomplete_input_is_rejected() {
    let directory = tempfile::tempdir().unwrap();
    let mut store = open(&directory);
    let large = entry(10, &"x".repeat(512 * 1024));
    assert!(matches!(
        store.put_lyrics_cache(&scope("alice", "song"), &large),
        Err(StoreError::InvalidInput(_))
    ));
    assert!(matches!(
        store.lyrics_cache(&scope("alice", ""), 0),
        Err(StoreError::InvalidInput(_))
    ));
    assert!(matches!(
        Store::open(Path::new("relative.sqlite3")),
        Err(StoreError::InvalidInput(_))
    ));
}

#[test]
fn upgrade_backs_up_first_and_a_failed_script_rolls_back() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("data.sqlite3");
    let mut connection = Connection::open(&path).unwrap();
    let first = "CREATE TABLE a (value TEXT); INSERT INTO a VALUES ('kept');";
    migrations::apply(&mut connection, &path, &[first]).unwrap();
    assert!(!migrations::backup_path(&path, 1).exists());

    let broken = [first, "CREATE TABLE b (value TEXT); INVALID SQL;"];
    assert!(migrations::apply(&mut connection, &path, &broken).is_err());
    let version = |connection: &Connection| -> u32 {
        connection
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap()
    };
    assert_eq!(version(&connection), 1);
    assert!(connection
        .execute("INSERT INTO b VALUES ('x')", [])
        .is_err());

    let second = [first, "ALTER TABLE a ADD COLUMN extra TEXT;"];
    migrations::apply(&mut connection, &path, &second).unwrap();
    assert_eq!(version(&connection), 2);
    let backup = Connection::open(migrations::backup_path(&path, 1)).unwrap();
    assert_eq!(version(&backup), 1);
    let value: String = backup
        .query_row("SELECT value FROM a", [], |row| row.get(0))
        .unwrap();
    assert_eq!(value, "kept");
}

#[test]
fn a_newer_or_corrupt_database_is_reported_and_left_untouched() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("data.sqlite3");
    drop(Store::open(&path).unwrap());
    let connection = Connection::open(&path).unwrap();
    connection.pragma_update(None, "user_version", 99).unwrap();
    drop(connection);
    assert!(matches!(
        Store::open(&path),
        Err(StoreError::NewerSchema(99))
    ));

    let corrupt = directory.path().join("corrupt.sqlite3");
    std::fs::write(&corrupt, b"not a database, long enough to be read as one").unwrap();
    assert!(matches!(
        Store::open(&corrupt),
        Err(StoreError::Database(_))
    ));
    assert!(std::fs::read(&corrupt).unwrap().starts_with(b"not a"));
}

#[test]
fn waveform_peaks_round_trip_and_validate_length() {
    let directory = tempfile::tempdir().unwrap();
    let mut store = open(&directory);
    let peaks: Vec<u8> = (0..=255).collect();
    store
        .put_waveform_peaks("server:song-1", &peaks, 100)
        .unwrap();
    assert_eq!(store.waveform_peaks("server:song-1").unwrap(), Some(peaks));
    assert_eq!(store.waveform_peaks("server:missing").unwrap(), None);
    assert!(matches!(
        store.put_waveform_peaks("server:bad", &[1, 2, 3], 100),
        Err(StoreError::InvalidInput(_))
    ));
    assert!(matches!(
        store.waveform_peaks(""),
        Err(StoreError::InvalidInput(_))
    ));
}
