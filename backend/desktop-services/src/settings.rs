use crate::error::{ServiceError, ServiceResult};
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::mpsc;

const CONFIG_FILENAME: &str = "config.json";
const CUSTOM_CSS_FILENAME: &str = "custom.css";
const CUSTOM_CSS_DEBOUNCE_MS: u64 = 100;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomCssPayload {
    pub content: String,
    pub exists: bool,
    pub path: String,
}

pub struct SettingsStore {
    path: PathBuf,
    defaults: Map<String, Value>,
    data: Mutex<Map<String, Value>>,
    writer: Mutex<()>,
}

impl SettingsStore {
    pub fn open(store_dir: &Path, defaults: Map<String, Value>) -> ServiceResult<Self> {
        std::fs::create_dir_all(store_dir)?;
        let path = store_dir.join(CONFIG_FILENAME);
        let loaded = match std::fs::read_to_string(&path) {
            Ok(raw) => serde_json::from_str::<Value>(&raw)
                .ok()
                .and_then(|v| v.as_object().cloned())
                .unwrap_or_default(),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Map::new(),
            Err(e) => return Err(ServiceError::Io(e)),
        };
        Ok(Self {
            path,
            defaults,
            data: Mutex::new(loaded),
            writer: Mutex::new(()),
        })
    }

    pub fn dir(&self) -> &Path {
        self.path.parent().unwrap_or_else(|| Path::new("."))
    }

    pub fn get(&self, property: &str) -> Option<Value> {
        let data = self.data.lock();
        lookup_dot_path(&data, property)
            .cloned()
            .or_else(|| lookup_dot_path(&self.defaults, property).cloned())
    }

    pub fn set(&self, property: &str, value: Value) -> ServiceResult<()> {
        self.update_in_memory([(property, value)]);
        self.flush()
    }

    /// Apply UI changes in order. The caller may defer flush() to a blocking worker.
    pub fn update_in_memory<'a>(&self, changes: impl IntoIterator<Item = (&'a str, Value)>) {
        let mut data = self.data.lock();
        for (key, value) in changes {
            set_dot_path(&mut data, key, value);
        }
    }

    pub fn delete(&self, property: &str) -> ServiceResult<()> {
        delete_dot_path(&mut self.data.lock(), property);
        self.flush()
    }

    pub fn flush(&self) -> ServiceResult<()> {
        // Serialize snapshots through rename, but let readers proceed during disk I/O.
        let _writer = self.writer.lock();
        let snapshot = self.data.lock().clone();
        write_json_atomic(&self.path, &Value::Object(snapshot))
    }
}

fn lookup_dot_path<'a>(root: &'a Map<String, Value>, path: &str) -> Option<&'a Value> {
    if let Some(direct) = root.get(path) {
        return Some(direct);
    }
    let mut parts = path.split('.');
    let first = parts.next()?;
    let mut current = root.get(first)?;
    for part in parts {
        current = current.as_object()?.get(part)?;
    }
    Some(current)
}

fn set_dot_path(root: &mut Map<String, Value>, path: &str, value: Value) {
    let parts: Vec<&str> = path.split('.').collect();
    if parts.len() <= 1 {
        root.insert(path.to_string(), value);
        return;
    }
    let mut current = root;
    for part in &parts[..parts.len() - 1] {
        let entry = current
            .entry((*part).to_string())
            .or_insert_with(|| Value::Object(Map::new()));
        if !entry.is_object() {
            *entry = Value::Object(Map::new());
        }
        current = entry.as_object_mut().expect("object inserted");
    }
    current.insert(parts[parts.len() - 1].to_string(), value);
}

fn delete_dot_path(root: &mut Map<String, Value>, path: &str) {
    if root.remove(path).is_some() {
        return;
    }
    let parts: Vec<&str> = path.split('.').collect();
    if parts.len() <= 1 {
        return;
    }
    let mut current = root;
    for part in &parts[..parts.len() - 1] {
        let Some(next) = current.get_mut(*part).and_then(Value::as_object_mut) else {
            return;
        };
        current = next;
    }
    current.remove(parts[parts.len() - 1]);
}

fn write_json_atomic(path: &Path, value: &Value) -> ServiceResult<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let bytes = serde_json::to_vec_pretty(value)?;
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let tmp = path.with_extension(format!("{}.{}.tmp", std::process::id(), nonce));
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, path)?;
    Ok(())
}

pub fn read_custom_css(store_dir: &Path) -> CustomCssPayload {
    let css_path = store_dir.join(CUSTOM_CSS_FILENAME);
    let path_str = css_path.to_string_lossy().into_owned();
    match std::fs::read_to_string(&css_path) {
        Ok(content) => CustomCssPayload {
            content,
            exists: true,
            path: path_str,
        },
        Err(_) => CustomCssPayload {
            content: String::new(),
            exists: false,
            path: path_str,
        },
    }
}

pub fn save_custom_css(store_dir: &Path, content: &str) -> ServiceResult<CustomCssPayload> {
    std::fs::create_dir_all(store_dir)?;
    let css_path = store_dir.join(CUSTOM_CSS_FILENAME);
    std::fs::write(&css_path, content)?;
    Ok(CustomCssPayload {
        content: content.to_string(),
        exists: true,
        path: css_path.to_string_lossy().into_owned(),
    })
}

pub struct CustomCssWatcher {
    _watcher: RecommendedWatcher,
}

impl CustomCssWatcher {
    pub fn start(
        store_dir: PathBuf,
        on_update: Arc<dyn Fn(CustomCssPayload) + Send + Sync>,
    ) -> ServiceResult<Self> {
        std::fs::create_dir_all(&store_dir)?;
        let (tx, mut rx) = mpsc::unbounded_channel::<()>();
        let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
            if let Ok(event) = res {
                let matches = event.paths.iter().any(|p| {
                    p.file_name()
                        .and_then(|n| n.to_str())
                        .is_some_and(|name| name == CUSTOM_CSS_FILENAME)
                });
                if matches {
                    let _ = tx.send(());
                }
            }
        })
        .map_err(|e| ServiceError::Other(e.to_string()))?;
        watcher
            .watch(&store_dir, RecursiveMode::NonRecursive)
            .map_err(|e| ServiceError::Other(e.to_string()))?;

        tokio::spawn(async move {
            while rx.recv().await.is_some() {
                tokio::time::sleep(Duration::from_millis(CUSTOM_CSS_DEBOUNCE_MS)).await;
                while rx.try_recv().is_ok() {}
                on_update(read_custom_css(&store_dir));
            }
        });
        Ok(Self { _watcher: watcher })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn settings_store_supports_defaults_dot_paths_and_persistence() {
        let dir = tempfile::tempdir().unwrap();
        let mut defaults = Map::new();
        defaults.insert("window_enable_tray".into(), json!(true));
        let store = SettingsStore::open(dir.path(), defaults.clone()).unwrap();
        assert_eq!(store.get("window_enable_tray"), Some(json!(true)));
        store.set("nested.key", json!("hello")).unwrap();
        assert_eq!(store.get("nested.key"), Some(json!("hello")));

        let reopened = SettingsStore::open(dir.path(), defaults).unwrap();
        assert_eq!(reopened.get("nested.key"), Some(json!("hello")));
        reopened.delete("nested.key").unwrap();
        assert_eq!(reopened.get("nested.key"), None);
    }

    #[test]
    fn concurrent_window_and_preference_changes_survive_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let store = SettingsStore::open(dir.path(), Map::new()).unwrap();
        std::thread::scope(|scope| {
            scope.spawn(|| store.set("theme", json!("dark")).unwrap());
            store.update_in_memory([("bounds.x", json!(120)), ("maximized", json!(true))]);
            store.flush().unwrap();
        });
        let reopened = SettingsStore::open(dir.path(), Map::new()).unwrap();
        for key in ["theme", "bounds.x", "maximized"] {
            assert!(store.get(key).is_some());
            assert_eq!(store.get(key), reopened.get(key));
        }
    }

    #[test]
    fn custom_css_reads_and_saves_cleanly() {
        let dir = tempfile::tempdir().unwrap();
        let empty = read_custom_css(dir.path());
        assert!(!empty.exists);
        assert!(empty.content.is_empty());

        let saved = save_custom_css(dir.path(), "body { opacity: 0.99; }").unwrap();
        assert!(saved.exists);
        assert_eq!(saved.content, "body { opacity: 0.99; }");
        assert_eq!(
            read_custom_css(dir.path()).content,
            "body { opacity: 0.99; }"
        );
    }
}
