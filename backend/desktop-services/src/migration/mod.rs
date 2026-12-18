use crate::error::{ServiceError, ServiceResult};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const MIGRATION_MARKER_FILE: &str = ".tauri-migrated-v1";
pub const MIGRATION_BACKUP_DIR: &str = ".tauri-migration-backup-v1";
pub const MIGRATION_STAGING_DIR: &str = ".tauri-migration-staging-v1";
pub const SNAPSHOT_FILENAME: &str = "hibiki-user-data.json";
pub const SNAPSHOT_IMPORTED_MARKER: &str = ".tauri-snapshot-imported-v1";
pub const USER_DATA_FORMAT: &str = "hibiki-user-data";
pub const USER_DATA_FORMAT_VERSION: u64 = 1;

const CONFIG_FILENAME: &str = "config.json";
const CUSTOM_CSS_FILENAME: &str = "custom.css";
const THEMES_DIRNAME: &str = "Themes";
const LEGACY_DB_FILENAME: &str = "local-store.sqlite3";
const TAURI_DB_FILENAME: &str = "hibiki.sqlite";

const SQLITE_SIDE_SUFFIXES: [&str; 2] = ["-wal", "-shm"];
const REQUIRED_SNAPSHOT_KEYS: [&str; 6] = [
    "appVersion",
    "exportedAt",
    "lyricsBindings",
    "queue",
    "servers",
    "settings",
];

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrationRecord {
    pub version: u32,
    pub migrated_at_epoch_ms: u64,
    pub source_dir: Option<String>,
    pub migrated_items: Vec<String>,
    pub backed_up_items: Vec<String>,
    pub snapshot_detected: bool,
    pub has_legacy_credentials: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MigrationStatus {
    Migrated,
    AlreadyMigrated,
    NoLegacyData,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrationOutcome {
    pub status: MigrationStatus,
    pub record: MigrationRecord,
}

struct CopyTask {
    label: String,
    src_name: String,
    dst_name: String,
    is_dir: bool,
}

struct RollbackGuard {
    created_files: Vec<PathBuf>,
    created_dirs: Vec<PathBuf>,
    staging_dir: PathBuf,
    armed: bool,
}

impl RollbackGuard {
    fn new(staging_dir: PathBuf) -> Self {
        Self {
            created_files: Vec::new(),
            created_dirs: Vec::new(),
            staging_dir,
            armed: true,
        }
    }

    fn track_file(&mut self, path: PathBuf) {
        self.created_files.push(path);
    }

    fn track_dir(&mut self, path: PathBuf) {
        self.created_dirs.push(path);
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for RollbackGuard {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        for file in self.created_files.iter().rev() {
            let _ = fs::remove_file(file);
        }
        for dir in self.created_dirs.iter().rev() {
            let _ = fs::remove_dir_all(dir);
        }
        let _ = fs::remove_dir_all(&self.staging_dir);
    }
}

pub fn migrate_user_data(
    source_dir: Option<&Path>,
    target_dir: &Path,
) -> ServiceResult<MigrationOutcome> {
    let marker_path = target_dir.join(MIGRATION_MARKER_FILE);
    if marker_path.exists() {
        let record = read_marker(&marker_path)?;
        return Ok(MigrationOutcome {
            status: MigrationStatus::AlreadyMigrated,
            record,
        });
    }

    fs::create_dir_all(target_dir)?;
    let staging_dir = target_dir.join(MIGRATION_STAGING_DIR);
    if staging_dir.exists() {
        fs::remove_dir_all(&staging_dir)?;
    }

    let Some(source) = source_dir.filter(|dir| dir.is_dir()) else {
        return finish_empty(&marker_path, None);
    };

    let same_dir = paths_refer_to_same_dir(source, target_dir);
    let tasks = collect_copy_tasks(source, target_dir, same_dir);
    let has_legacy_credentials = detect_legacy_credentials(&source.join(CONFIG_FILENAME));
    let snapshot_detected = has_valid_snapshot(source, target_dir, same_dir);

    if tasks.is_empty()
        && !has_legacy_credentials
        && !snapshot_detected
        && !has_any_artifact(source)
    {
        return finish_empty(&marker_path, None);
    }

    run_staged_migration(
        source,
        target_dir,
        &staging_dir,
        &marker_path,
        &tasks,
        snapshot_detected,
        has_legacy_credentials,
    )
}

fn has_valid_snapshot(source: &Path, target: &Path, same_dir: bool) -> bool {
    is_valid_snapshot_file(&source.join(SNAPSHOT_FILENAME))
        || (!same_dir && is_valid_snapshot_file(&target.join(SNAPSHOT_FILENAME)))
}

fn run_staged_migration(
    source: &Path,
    target_dir: &Path,
    staging_dir: &Path,
    marker_path: &Path,
    tasks: &[CopyTask],
    snapshot_detected: bool,
    has_legacy_credentials: bool,
) -> ServiceResult<MigrationOutcome> {
    fs::create_dir_all(staging_dir)?;
    let mut guard = RollbackGuard::new(staging_dir.to_path_buf());
    stage_tasks(source, staging_dir, tasks)?;

    let backed_up_items = create_backup(source, target_dir, &mut guard)?;
    let migrated_items = apply_staged_tasks(staging_dir, target_dir, tasks, &mut guard)?;

    let record = MigrationRecord {
        version: 1,
        migrated_at_epoch_ms: now_epoch_ms(),
        source_dir: Some(source.to_string_lossy().into_owned()),
        migrated_items,
        backed_up_items,
        snapshot_detected,
        has_legacy_credentials,
    };
    write_json_atomic(marker_path, &record)?;
    guard.disarm();
    let _ = fs::remove_dir_all(staging_dir);

    let status = if record.migrated_items.is_empty()
        && record.backed_up_items.is_empty()
        && !snapshot_detected
    {
        MigrationStatus::NoLegacyData
    } else {
        MigrationStatus::Migrated
    };
    Ok(MigrationOutcome { status, record })
}

pub fn detect_legacy_electron_dir(
    target_dir: &Path,
    app_data_root: Option<&Path>,
    is_debug: bool,
) -> Option<PathBuf> {
    let mut candidates = vec![target_dir.to_path_buf()];
    if let Some(root) = app_data_root {
        let names = if is_debug {
            ["Hibiki-dev", "hibiki-player-dev"]
        } else {
            ["Hibiki", "hibiki-player"]
        };
        for name in names {
            let candidate = root.join(name);
            if !candidates.contains(&candidate) {
                candidates.push(candidate);
            }
        }
    }
    candidates.into_iter().find(|dir| has_any_artifact(dir))
}

pub fn read_migration_record(target_dir: &Path) -> ServiceResult<Option<MigrationRecord>> {
    let path = target_dir.join(MIGRATION_MARKER_FILE);
    if !path.exists() {
        return Ok(None);
    }
    read_marker(&path).map(Some)
}

pub fn validate_user_data_snapshot(raw: &str) -> ServiceResult<Value> {
    let value: Value = serde_json::from_str(raw)?;
    let obj = value
        .as_object()
        .ok_or_else(|| ServiceError::InvalidRequest("Snapshot must be a JSON object".into()))?;
    let format = obj.get("format").and_then(Value::as_str);
    if format != Some(USER_DATA_FORMAT) {
        return Err(ServiceError::InvalidRequest(
            "Unsupported user data snapshot format".into(),
        ));
    }
    let version = obj.get("formatVersion").and_then(Value::as_u64);
    if version != Some(USER_DATA_FORMAT_VERSION) {
        return Err(ServiceError::InvalidRequest(
            "Unsupported user data snapshot version".into(),
        ));
    }
    for key in REQUIRED_SNAPSHOT_KEYS {
        if !obj.contains_key(key) {
            return Err(ServiceError::InvalidRequest(format!(
                "Snapshot missing required field: {key}"
            )));
        }
    }
    Ok(value)
}

pub fn load_pending_snapshot(target_dir: &Path) -> ServiceResult<Option<Value>> {
    if target_dir.join(SNAPSHOT_IMPORTED_MARKER).exists() {
        return Ok(None);
    }
    let snapshot_path = target_dir.join(SNAPSHOT_FILENAME);
    if !snapshot_path.is_file() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&snapshot_path)?;
    validate_user_data_snapshot(&raw).map(Some)
}

pub fn mark_snapshot_imported(target_dir: &Path) -> ServiceResult<()> {
    fs::create_dir_all(target_dir)?;
    let marker = target_dir.join(SNAPSHOT_IMPORTED_MARKER);
    write_json_atomic(
        &marker,
        &serde_json::json!({ "importedAtEpochMs": now_epoch_ms() }),
    )
}

fn finish_empty(marker_path: &Path, source: Option<&Path>) -> ServiceResult<MigrationOutcome> {
    let record = MigrationRecord {
        version: 1,
        migrated_at_epoch_ms: now_epoch_ms(),
        source_dir: source.map(|p| p.to_string_lossy().into_owned()),
        migrated_items: Vec::new(),
        backed_up_items: Vec::new(),
        snapshot_detected: false,
        has_legacy_credentials: false,
    };
    write_json_atomic(marker_path, &record)?;
    Ok(MigrationOutcome {
        status: MigrationStatus::NoLegacyData,
        record,
    })
}

fn collect_copy_tasks(source: &Path, target: &Path, same_dir: bool) -> Vec<CopyTask> {
    let mut tasks = collect_db_tasks(source, target);
    if same_dir {
        return tasks;
    }

    for (name, is_dir) in [
        (CONFIG_FILENAME, false),
        (CUSTOM_CSS_FILENAME, false),
        (THEMES_DIRNAME, true),
    ] {
        let src = source.join(name);
        let exists = if is_dir { src.is_dir() } else { src.is_file() };
        if exists && !target.join(name).exists() {
            tasks.push(CopyTask {
                label: name.into(),
                src_name: name.into(),
                dst_name: name.into(),
                is_dir,
            });
        }
    }

    if is_valid_snapshot_file(&source.join(SNAPSHOT_FILENAME))
        && !target.join(SNAPSHOT_FILENAME).exists()
    {
        tasks.push(CopyTask {
            label: SNAPSHOT_FILENAME.into(),
            src_name: SNAPSHOT_FILENAME.into(),
            dst_name: SNAPSHOT_FILENAME.into(),
            is_dir: false,
        });
    }
    tasks
}

fn collect_db_tasks(source: &Path, target: &Path) -> Vec<CopyTask> {
    let mut tasks = Vec::new();
    if target.join(TAURI_DB_FILENAME).exists() || !source.join(LEGACY_DB_FILENAME).is_file() {
        return tasks;
    }
    tasks.push(CopyTask {
        label: format!("{LEGACY_DB_FILENAME}->{TAURI_DB_FILENAME}"),
        src_name: LEGACY_DB_FILENAME.into(),
        dst_name: TAURI_DB_FILENAME.into(),
        is_dir: false,
    });
    for suffix in SQLITE_SIDE_SUFFIXES {
        let src_name = format!("{LEGACY_DB_FILENAME}{suffix}");
        if source.join(&src_name).is_file() {
            tasks.push(CopyTask {
                label: format!("{src_name}->{TAURI_DB_FILENAME}{suffix}"),
                src_name,
                dst_name: format!("{TAURI_DB_FILENAME}{suffix}"),
                is_dir: false,
            });
        }
    }
    tasks
}

fn stage_tasks(source: &Path, staging: &Path, tasks: &[CopyTask]) -> ServiceResult<()> {
    for task in tasks {
        let src = source.join(&task.src_name);
        let dst = staging.join(&task.dst_name);
        if task.is_dir {
            copy_dir_recursive(&src, &dst)?;
        } else {
            fs::copy(&src, &dst)?;
        }
    }
    Ok(())
}

fn create_backup(
    source: &Path,
    target: &Path,
    guard: &mut RollbackGuard,
) -> ServiceResult<Vec<String>> {
    let backup_dir = target.join(MIGRATION_BACKUP_DIR);
    let mut backed_up = Vec::new();
    let entries = [
        (CONFIG_FILENAME, false),
        (LEGACY_DB_FILENAME, false),
        (CUSTOM_CSS_FILENAME, false),
        (THEMES_DIRNAME, true),
    ];

    for (name, is_dir) in entries {
        let src = source.join(name);
        let exists = if is_dir { src.is_dir() } else { src.is_file() };
        if !exists {
            continue;
        }
        if !backup_dir.exists() {
            fs::create_dir_all(&backup_dir)?;
            guard.track_dir(backup_dir.clone());
        }
        let dst = backup_dir.join(name);
        if dst.exists() {
            continue;
        }
        if is_dir {
            copy_dir_recursive(&src, &dst)?;
            guard.track_dir(dst);
        } else {
            fs::copy(&src, &dst)?;
            guard.track_file(dst);
        }
        backed_up.push(name.into());
    }
    Ok(backed_up)
}

fn apply_staged_tasks(
    staging: &Path,
    target: &Path,
    tasks: &[CopyTask],
    guard: &mut RollbackGuard,
) -> ServiceResult<Vec<String>> {
    let mut migrated = Vec::new();
    for task in tasks {
        let src = staging.join(&task.dst_name);
        let dst = target.join(&task.dst_name);
        if task.is_dir {
            copy_dir_recursive(&src, &dst)?;
            guard.track_dir(dst);
        } else {
            fs::copy(&src, &dst)?;
            guard.track_file(dst);
        }
        migrated.push(task.label.clone());
    }
    Ok(migrated)
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> ServiceResult<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_recursive(&src_path, &dst_path)?;
        } else if file_type.is_file() {
            fs::copy(&src_path, &dst_path)?;
        }
    }
    Ok(())
}

fn has_any_artifact(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    dir.join(CONFIG_FILENAME).is_file()
        || dir.join(LEGACY_DB_FILENAME).is_file()
        || dir.join(CUSTOM_CSS_FILENAME).is_file()
        || dir.join(THEMES_DIRNAME).is_dir()
        || dir.join(SNAPSHOT_FILENAME).is_file()
}

fn detect_legacy_credentials(config_path: &Path) -> bool {
    let Ok(raw) = fs::read_to_string(config_path) else {
        return false;
    };
    let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&raw) else {
        return false;
    };
    map.get("server")
        .and_then(Value::as_object)
        .is_some_and(|servers| !servers.is_empty())
}

fn is_valid_snapshot_file(path: &Path) -> bool {
    let Ok(raw) = fs::read_to_string(path) else {
        return false;
    };
    validate_user_data_snapshot(&raw).is_ok()
}

fn paths_refer_to_same_dir(a: &Path, b: &Path) -> bool {
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(ca), Ok(cb)) => ca == cb,
        _ => a == b,
    }
}

fn read_marker(path: &Path) -> ServiceResult<MigrationRecord> {
    let raw = fs::read_to_string(path)?;
    serde_json::from_str(&raw).map_err(ServiceError::Serialization)
}

fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> ServiceResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let bytes = serde_json::to_vec_pretty(value)?;
    let tmp = path.with_extension(format!("{}.{}.tmp", std::process::id(), now_epoch_ms()));
    fs::write(&tmp, bytes)?;
    fs::rename(&tmp, path)?;
    Ok(())
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

#[cfg(test)]
mod tests;
