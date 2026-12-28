mod parser;

pub use parser::{is_valid_css_color, label_from_id};

use crate::error::{ServiceError, ServiceResult};
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use parser::{read_raw_theme, resolve_extends, RawCustomTheme, MAX_STYLESHEET_BYTES};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc;

const RELOAD_DEBOUNCE_MS: u64 = 150;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomTheme {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub app: Option<Map<String, Value>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub colors: Option<Map<String, Value>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extends: Option<String>,
    pub filename: String,
    pub id: String,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mantine_override: Option<Map<String, Value>>,
    pub mode: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stylesheet_contents: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warnings: Option<Vec<String>>,
}

pub fn load_themes_from_disk(themes_dir: &Path) -> ServiceResult<Vec<CustomTheme>> {
    std::fs::create_dir_all(themes_dir)?;
    let mut json_files: Vec<(String, PathBuf)> = Vec::new();
    for entry in std::fs::read_dir(themes_dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if !name.to_ascii_lowercase().ends_with(".json") {
            continue;
        }
        let path = entry.path();
        if std::fs::metadata(&path).is_ok_and(|m| m.is_file()) {
            json_files.push((name, path));
        }
    }

    let mut by_id: HashMap<String, RawCustomTheme> = HashMap::new();
    let mut parse_errors: HashMap<String, String> = HashMap::new();
    for (filename, path) in &json_files {
        let id = filename[..filename.len() - 5].to_string();
        match read_raw_theme(path) {
            Ok(raw) => {
                by_id.insert(id, raw);
            }
            Err(err) => {
                parse_errors.insert(id, err);
            }
        }
    }

    let mut themes = Vec::with_capacity(json_files.len());
    for (filename, _) in json_files {
        let id = filename[..filename.len() - 5].to_string();
        if let Some(error) = parse_errors.get(&id) {
            themes.push(CustomTheme {
                app: None,
                colors: None,
                error: Some(error.clone()),
                extends: None,
                filename,
                label: label_from_id(&id),
                id,
                mantine_override: None,
                mode: "dark".into(),
                stylesheet_contents: None,
                warnings: None,
            });
            continue;
        }
        let mut visited = HashSet::new();
        let (extends_builtin, fields, invalid_keys) =
            resolve_extends(&id, themes_dir, &by_id, &mut visited, 0);
        let canonical_base = std::fs::canonicalize(themes_dir).ok();
        let stylesheet_contents = fields
            .stylesheet_paths
            .iter()
            .filter_map(|p| read_bounded_stylesheet(canonical_base.as_deref()?, p))
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>();
        let warnings = if invalid_keys.is_empty() {
            None
        } else {
            Some(vec![format!(
                "Ignored invalid color value(s) for: {}",
                invalid_keys.join(", ")
            )])
        };
        themes.push(CustomTheme {
            app: fields.app,
            colors: fields.colors,
            error: None,
            extends: extends_builtin,
            filename,
            label: label_from_id(&id),
            id,
            mantine_override: fields.mantine_override,
            mode: fields.mode,
            stylesheet_contents: Some(stylesheet_contents),
            warnings,
        });
    }
    themes.sort_by_key(|a| a.label.to_lowercase());
    Ok(themes)
}

fn read_bounded_stylesheet(canonical_base: &Path, path: &Path) -> Option<String> {
    let canonical = std::fs::canonicalize(path).ok()?;
    if !canonical.starts_with(canonical_base) {
        return None;
    }
    let meta = std::fs::metadata(&canonical).ok()?;
    if !meta.is_file() || meta.len() > MAX_STYLESHEET_BYTES {
        return None;
    }
    std::fs::read_to_string(&canonical).ok()
}

pub struct CustomThemesWatcher {
    _watcher: RecommendedWatcher,
}

impl CustomThemesWatcher {
    pub fn start(
        themes_dir: PathBuf,
        on_update: Arc<dyn Fn(Vec<CustomTheme>) + Send + Sync>,
    ) -> ServiceResult<Self> {
        std::fs::create_dir_all(&themes_dir)?;
        let (tx, mut rx) = mpsc::unbounded_channel::<()>();
        let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
            if let Ok(event) = res {
                let relevant = event.paths.is_empty()
                    || event.paths.iter().any(|p| {
                        p.extension()
                            .and_then(|e| e.to_str())
                            .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
                    });
                if relevant {
                    let _ = tx.send(());
                }
            }
        })
        .map_err(|e| ServiceError::Other(e.to_string()))?;
        watcher
            .watch(&themes_dir, RecursiveMode::NonRecursive)
            .map_err(|e| ServiceError::Other(e.to_string()))?;

        tokio::spawn(async move {
            while rx.recv().await.is_some() {
                tokio::time::sleep(Duration::from_millis(RELOAD_DEBOUNCE_MS)).await;
                while rx.try_recv().is_ok() {}
                if let Ok(themes) = load_themes_from_disk(&themes_dir) {
                    on_update(themes);
                }
            }
        });
        Ok(Self { _watcher: watcher })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_colors_and_resolves_extends_and_traversal_guard() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("extra.css"), "body { color: #fff; }").unwrap();
        std::fs::write(
            dir.path().join("base-dark.json"),
            r##"{"mode":"dark","colors":{"primary":"#112233","bad":"not-a-color"},"stylesheets":["extra.css","../escape.css"]}"##,
        )
        .unwrap();
        std::fs::write(
            dir.path().join("child.json"),
            r#"{"extends":"base-dark","colors":{"accent":"rgb(10, 20, 30)"}}"#,
        )
        .unwrap();
        std::fs::write(dir.path().join("broken.json"), "not json").unwrap();

        let themes = load_themes_from_disk(dir.path()).unwrap();
        assert_eq!(themes.len(), 3);
        let child = themes.iter().find(|t| t.id == "child").unwrap();
        assert_eq!(child.label, "Child");
        assert_eq!(child.colors.as_ref().unwrap()["primary"], "#112233");
        assert_eq!(child.colors.as_ref().unwrap()["accent"], "rgb(10, 20, 30)");
        assert!(!child.colors.as_ref().unwrap().contains_key("bad"));
        assert_eq!(
            child.stylesheet_contents.as_ref().unwrap(),
            &vec!["body { color: #fff; }"]
        );
        assert!(child.warnings.as_ref().unwrap()[0].contains("bad"));

        let broken = themes.iter().find(|t| t.id == "broken").unwrap();
        assert!(broken.error.is_some());
    }

    #[test]
    fn rejects_symlink_escape_and_oversized_stylesheets() {
        let root = tempfile::tempdir().unwrap();
        let themes_dir = root.path().join("themes");
        std::fs::create_dir_all(&themes_dir).unwrap();

        let outside = root.path().join("secret.css");
        std::fs::write(&outside, "body { background: red; }").unwrap();

        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside, themes_dir.join("escape-link.css")).unwrap();

        let oversized = themes_dir.join("huge.css");
        std::fs::write(&oversized, vec![b'a'; (MAX_STYLESHEET_BYTES + 1) as usize]).unwrap();

        std::fs::write(themes_dir.join("ok.css"), "body { color: #000; }").unwrap();
        std::fs::write(
            themes_dir.join("theme.json"),
            r#"{"mode":"dark","stylesheets":["ok.css","escape-link.css","huge.css"]}"#,
        )
        .unwrap();

        let themes = load_themes_from_disk(&themes_dir).unwrap();
        let theme = themes.iter().find(|t| t.id == "theme").unwrap();
        assert_eq!(
            theme.stylesheet_contents.as_ref().unwrap(),
            &vec!["body { color: #000; }"]
        );
    }
}
