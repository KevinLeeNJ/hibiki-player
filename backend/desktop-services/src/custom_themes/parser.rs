use regex::Regex;
use serde::Deserialize;
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

const MAX_EXTENDS_DEPTH: usize = 10;
pub(super) const MAX_STYLESHEET_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct RawCustomTheme {
    app: Option<Map<String, Value>>,
    colors: Option<Map<String, Value>>,
    extends: Option<String>,
    mantine_override: Option<Map<String, Value>>,
    mode: Option<String>,
    stylesheets: Option<Vec<String>>,
}

#[derive(Clone, Debug, Default)]
pub(super) struct ResolvedFields {
    pub(super) app: Option<Map<String, Value>>,
    pub(super) colors: Option<Map<String, Value>>,
    pub(super) mantine_override: Option<Map<String, Value>>,
    pub(super) mode: String,
    pub(super) stylesheet_paths: Vec<PathBuf>,
}

pub fn is_valid_css_color(value: &str) -> bool {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return false;
    }
    static COLOR_RE: OnceLock<Regex> = OnceLock::new();
    let re = COLOR_RE.get_or_init(|| {
        Regex::new(concat!(
            r"(?i)^(?:",
            r"#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})",
            r"|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(\s*[^()]+\s*\)",
            r")$"
        ))
        .expect("valid color regex")
    });
    re.is_match(trimmed)
}

pub fn label_from_id(id: &str) -> String {
    let spaced = id
        .split(['-', '_'])
        .filter(|part| !part.is_empty())
        .map(|word| {
            let mut chars = word.chars();
            match chars.next() {
                Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ");
    if spaced.trim().is_empty() {
        id.to_string()
    } else {
        spaced
    }
}

pub(super) fn read_raw_theme(path: &Path) -> Result<RawCustomTheme, String> {
    let content = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let val: Value = serde_json::from_str(&content).map_err(|e| e.to_string())?;
    if !val.is_object() {
        return Err("Theme file must contain a JSON object".into());
    }
    serde_json::from_value(val).map_err(|e| e.to_string())
}

pub(super) fn resolve_extends(
    id: &str,
    themes_dir: &Path,
    by_id: &HashMap<String, RawCustomTheme>,
    visited: &mut HashSet<String>,
    depth: usize,
) -> (Option<String>, ResolvedFields, Vec<String>) {
    let Some(raw) = by_id.get(id) else {
        return (
            None,
            ResolvedFields {
                mode: "dark".into(),
                ..Default::default()
            },
            Vec::new(),
        );
    };
    if !visited.insert(id.to_string()) || depth > MAX_EXTENDS_DEPTH {
        return (
            None,
            ResolvedFields {
                mode: "dark".into(),
                ..Default::default()
            },
            Vec::new(),
        );
    }
    let (sanitized_colors, invalid_keys) = sanitize_colors(raw.colors.as_ref());
    let own = ResolvedFields {
        app: raw.app.clone(),
        colors: sanitized_colors,
        mantine_override: raw.mantine_override.clone(),
        mode: raw.mode.clone().unwrap_or_else(|| "dark".into()),
        stylesheet_paths: resolve_stylesheet_paths(themes_dir, raw.stylesheets.as_deref()),
    };
    let Some(parent_id) = raw.extends.as_deref().filter(|s| !s.is_empty()) else {
        return (None, own, invalid_keys);
    };
    if by_id.contains_key(parent_id) {
        let (_, parent_fields, mut parent_invalid) =
            resolve_extends(parent_id, themes_dir, by_id, visited, depth + 1);
        parent_invalid.extend(invalid_keys);
        return (None, merge_fields(parent_fields, own), parent_invalid);
    }
    (Some(parent_id.to_string()), own, invalid_keys)
}

fn sanitize_colors(
    colors: Option<&Map<String, Value>>,
) -> (Option<Map<String, Value>>, Vec<String>) {
    let Some(colors) = colors else {
        return (None, Vec::new());
    };
    let mut sanitized = Map::new();
    let mut invalid = Vec::new();
    for (k, v) in colors {
        if v.as_str().is_some_and(is_valid_css_color) {
            sanitized.insert(k.clone(), v.clone());
        } else {
            invalid.push(k.clone());
        }
    }
    (Some(sanitized), invalid)
}

fn resolve_stylesheet_paths(themes_dir: &Path, stylesheets: Option<&[String]>) -> Vec<PathBuf> {
    let Some(list) = stylesheets else {
        return Vec::new();
    };
    let Ok(canonical_base) = std::fs::canonicalize(themes_dir) else {
        return Vec::new();
    };
    let mut resolved = Vec::new();
    for rel in list {
        if rel.trim().is_empty() {
            continue;
        }
        let Ok(canonical_candidate) = std::fs::canonicalize(canonical_base.join(rel)) else {
            continue;
        };
        if !canonical_candidate.starts_with(&canonical_base) {
            continue;
        }
        let Ok(meta) = std::fs::metadata(&canonical_candidate) else {
            continue;
        };
        if meta.is_file() && meta.len() <= MAX_STYLESHEET_BYTES {
            resolved.push(canonical_candidate);
        }
    }
    resolved
}

fn merge_maps(
    base: Option<Map<String, Value>>,
    override_map: Option<Map<String, Value>>,
) -> Option<Map<String, Value>> {
    let mut merged = base.unwrap_or_default();
    if let Some(ov) = override_map {
        for (k, v) in ov {
            merged.insert(k, v);
        }
    }
    Some(merged)
}

fn merge_fields(base: ResolvedFields, ov: ResolvedFields) -> ResolvedFields {
    let mut paths = base.stylesheet_paths;
    paths.extend(ov.stylesheet_paths);
    ResolvedFields {
        app: merge_maps(base.app, ov.app),
        colors: merge_maps(base.colors, ov.colors),
        mantine_override: merge_maps(base.mantine_override, ov.mantine_override),
        mode: if ov.mode.is_empty() {
            base.mode
        } else {
            ov.mode
        },
        stylesheet_paths: paths,
    }
}
