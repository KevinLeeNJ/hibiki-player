use super::*;
use serde_json::json;
use std::collections::BTreeMap;

fn snapshot_tree(root: &Path) -> BTreeMap<String, Vec<u8>> {
    fn walk(base: &Path, dir: &Path, out: &mut BTreeMap<String, Vec<u8>>) {
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let rel = path
                .strip_prefix(base)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            if path.is_dir() {
                walk(base, &path, out);
            } else if path.is_file() {
                out.insert(rel, fs::read(&path).unwrap());
            }
        }
    }
    let mut out = BTreeMap::new();
    walk(root, root, &mut out);
    out
}

fn valid_snapshot_json() -> String {
    json!({
        "appVersion": "0.1.0-beta.4",
        "exportedAt": "2026-12-17T00:00:00.000Z",
        "format": "hibiki-user-data",
        "formatVersion": 1,
        "lyricsBindings": [],
        "queue": {
            "default": [],
            "index": -1,
            "priority": [],
            "repeat": "none",
            "shuffle": "none",
            "shuffled": [],
            "songs": []
        },
        "servers": [{
            "id": "srv-1",
            "isCurrent": true,
            "name": "Home",
            "type": "navidrome",
            "url": "https://music.example.com",
            "username": "alice"
        }],
        "settings": { "values": {}, "version": 20 }
    })
    .to_string()
}

#[test]
fn migrates_cross_directory_and_is_strictly_idempotent() {
    let src = tempfile::tempdir().unwrap();
    let dst = tempfile::tempdir().unwrap();

    fs::write(
        src.path().join("config.json"),
        r#"{"theme":"dark","server":{"srv-1":"deadbeef"}}"#,
    )
    .unwrap();
    fs::write(src.path().join("local-store.sqlite3"), b"sqlite-main").unwrap();
    fs::write(src.path().join("local-store.sqlite3-wal"), b"sqlite-wal").unwrap();
    fs::write(src.path().join("custom.css"), "body { color: red; }").unwrap();
    fs::create_dir_all(src.path().join("Themes/neon")).unwrap();
    fs::write(
        src.path().join("Themes/neon/theme.json"),
        r#"{"name":"Neon"}"#,
    )
    .unwrap();
    fs::write(src.path().join(SNAPSHOT_FILENAME), valid_snapshot_json()).unwrap();

    let src_before = snapshot_tree(src.path());

    let first = migrate_user_data(Some(src.path()), dst.path()).unwrap();
    assert_eq!(first.status, MigrationStatus::Migrated);
    assert!(first.record.has_legacy_credentials);
    assert!(first.record.snapshot_detected);
    assert_eq!(
        fs::read(dst.path().join("hibiki.sqlite")).unwrap(),
        b"sqlite-main"
    );
    assert_eq!(
        fs::read(dst.path().join("hibiki.sqlite-wal")).unwrap(),
        b"sqlite-wal"
    );
    assert_eq!(
        fs::read_to_string(dst.path().join("custom.css")).unwrap(),
        "body { color: red; }"
    );
    assert!(dst.path().join("Themes/neon/theme.json").is_file());
    assert!(dst
        .path()
        .join(MIGRATION_BACKUP_DIR)
        .join("config.json")
        .is_file());
    assert!(dst.path().join(MIGRATION_MARKER_FILE).is_file());
    assert!(!dst.path().join(MIGRATION_STAGING_DIR).exists());
    assert_eq!(snapshot_tree(src.path()), src_before);

    let dst_after_first = snapshot_tree(dst.path());

    let second = migrate_user_data(Some(src.path()), dst.path()).unwrap();
    assert_eq!(second.status, MigrationStatus::AlreadyMigrated);
    assert_eq!(second.record, first.record);
    assert_eq!(snapshot_tree(dst.path()), dst_after_first);
}

#[test]
fn migrates_in_place_electron_directory_without_modifying_source_files() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(
        dir.path().join("config.json"),
        r#"{"window_enable_tray":false}"#,
    )
    .unwrap();
    fs::write(dir.path().join("local-store.sqlite3"), b"legacy-db").unwrap();
    fs::write(dir.path().join("custom.css"), "body {}").unwrap();

    let first = migrate_user_data(Some(dir.path()), dir.path()).unwrap();
    assert_eq!(first.status, MigrationStatus::Migrated);
    assert!(!first.record.has_legacy_credentials);
    assert_eq!(
        fs::read(dir.path().join("local-store.sqlite3")).unwrap(),
        b"legacy-db"
    );
    assert_eq!(
        fs::read(dir.path().join("hibiki.sqlite")).unwrap(),
        b"legacy-db"
    );
    assert!(dir
        .path()
        .join(MIGRATION_BACKUP_DIR)
        .join("local-store.sqlite3")
        .is_file());

    let tree = snapshot_tree(dir.path());
    let second = migrate_user_data(Some(dir.path()), dir.path()).unwrap();
    assert_eq!(second.status, MigrationStatus::AlreadyMigrated);
    assert_eq!(snapshot_tree(dir.path()), tree);
}

#[test]
fn rolls_back_completely_when_backup_path_conflicts() {
    let src = tempfile::tempdir().unwrap();
    let dst = tempfile::tempdir().unwrap();

    fs::write(src.path().join("config.json"), r#"{"theme":"dark"}"#).unwrap();
    fs::write(src.path().join("local-store.sqlite3"), b"db").unwrap();
    // Place a regular file where `.tauri-migration-backup-v1` directory must be created.
    fs::write(dst.path().join(MIGRATION_BACKUP_DIR), b"blocking-file").unwrap();
    fs::write(dst.path().join("keep.txt"), b"untouched").unwrap();

    let src_before = snapshot_tree(src.path());
    let dst_before = snapshot_tree(dst.path());

    let err = migrate_user_data(Some(src.path()), dst.path()).unwrap_err();
    assert!(matches!(err, ServiceError::Io(_)));
    assert_eq!(snapshot_tree(src.path()), src_before);
    assert_eq!(snapshot_tree(dst.path()), dst_before);
    assert!(!dst.path().join(MIGRATION_MARKER_FILE).exists());
}

#[test]
fn rolls_back_earlier_copied_files_when_later_task_fails() {
    let src = tempfile::tempdir().unwrap();
    let dst = tempfile::tempdir().unwrap();

    fs::write(src.path().join("local-store.sqlite3"), b"db").unwrap();
    fs::write(src.path().join("local-store.sqlite3-wal"), b"wal").unwrap();
    fs::write(src.path().join("config.json"), r#"{"theme":"dark"}"#).unwrap();
    // Create a directory at `hibiki.sqlite-wal` so copying the WAL file fails after `hibiki.sqlite` is copied.
    fs::create_dir_all(dst.path().join("hibiki.sqlite-wal")).unwrap();
    fs::write(dst.path().join("keep.txt"), b"safe").unwrap();

    let src_before = snapshot_tree(src.path());
    let err = migrate_user_data(Some(src.path()), dst.path()).unwrap_err();
    assert!(matches!(err, ServiceError::Io(_)));
    assert_eq!(snapshot_tree(src.path()), src_before);
    assert!(!dst.path().join("hibiki.sqlite").exists());
    assert!(!dst.path().join("config.json").exists());
    assert!(!dst.path().join(MIGRATION_BACKUP_DIR).exists());
    assert!(!dst.path().join(MIGRATION_MARKER_FILE).exists());
    assert!(!dst.path().join(MIGRATION_STAGING_DIR).exists());
    assert_eq!(fs::read(dst.path().join("keep.txt")).unwrap(), b"safe");
    assert!(dst.path().join("hibiki.sqlite-wal").is_dir());
}

#[test]
fn handles_missing_or_empty_source_cleanly() {
    let dst = tempfile::tempdir().unwrap();
    let first = migrate_user_data(None, dst.path()).unwrap();
    assert_eq!(first.status, MigrationStatus::NoLegacyData);
    assert!(dst.path().join(MIGRATION_MARKER_FILE).is_file());

    let second = migrate_user_data(None, dst.path()).unwrap();
    assert_eq!(second.status, MigrationStatus::AlreadyMigrated);
}

#[test]
fn validates_and_consumes_user_data_snapshot_once() {
    assert!(validate_user_data_snapshot(&valid_snapshot_json()).is_ok());
    assert!(validate_user_data_snapshot(r#"{"format":"other","formatVersion":1}"#).is_err());
    assert!(
        validate_user_data_snapshot(r#"{"format":"hibiki-user-data","formatVersion":2}"#).is_err()
    );
    assert!(validate_user_data_snapshot("not-json").is_err());

    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join(SNAPSHOT_FILENAME), valid_snapshot_json()).unwrap();
    assert!(load_pending_snapshot(dir.path()).unwrap().is_some());

    mark_snapshot_imported(dir.path()).unwrap();
    assert!(load_pending_snapshot(dir.path()).unwrap().is_none());
}

#[test]
fn detects_legacy_electron_dir_respecting_isolation() {
    let root = tempfile::tempdir().unwrap();
    let legacy = root.path().join("Hibiki");
    fs::create_dir_all(&legacy).unwrap();
    fs::write(legacy.join("config.json"), "{}").unwrap();

    let isolated = tempfile::tempdir().unwrap();
    assert_eq!(
        detect_legacy_electron_dir(isolated.path(), None, false),
        None
    );
    assert_eq!(
        detect_legacy_electron_dir(isolated.path(), Some(root.path()), false),
        Some(legacy)
    );
}
