use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const ALLOWED_PLATFORMS: &[&str] = &["wy", "tx", "kw", "kg", "mg"];
pub const ALLOWED_QUALITIES: &[&str] = &["128k", "320k", "flac", "flac24bit"];

/// Ordered from lowest to highest for fallback ladder construction.
const QUALITY_ORDER: &[&str] = &["128k", "320k", "flac", "flac24bit"];

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptMeta {
    pub name: String,
    pub description: String,
    pub version: String,
    pub author: String,
    pub homepage: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceCapability {
    pub actions: Vec<String>,
    pub qualitys: Vec<String>,
}

pub fn parse_script_header(script: &str) -> ScriptMeta {
    let mut meta = ScriptMeta::default();
    let trimmed = script.trim_start_matches('\u{feff}').trim_start();
    if let Some(rest) = trimmed.strip_prefix("/*") {
        if let Some(end) = rest.find("*/") {
            for line in rest[..end].lines() {
                let cleaned = line.trim().trim_start_matches('*').trim();
                if let Some(val) = cleaned.strip_prefix("@name") {
                    if let Some(v) = extract_tag_value(val) {
                        meta.name = v;
                    }
                } else if let Some(val) = cleaned.strip_prefix("@description") {
                    if let Some(v) = extract_tag_value(val) {
                        meta.description = v;
                    }
                } else if let Some(val) = cleaned.strip_prefix("@version") {
                    if let Some(v) = extract_tag_value(val) {
                        meta.version = v;
                    }
                } else if let Some(val) = cleaned.strip_prefix("@author") {
                    if let Some(v) = extract_tag_value(val) {
                        meta.author = v;
                    }
                } else if let Some(val) = cleaned.strip_prefix("@homepage") {
                    if let Some(v) = extract_tag_value(val) {
                        meta.homepage = v;
                    }
                }
            }
        }
    }
    if meta.name.is_empty() {
        meta.name = "Unnamed LX Source".into();
    }
    if meta.version.is_empty() {
        meta.version = "0.0.0".into();
    }
    meta
}

fn extract_tag_value(rest: &str) -> Option<String> {
    if !rest.is_empty() && !rest.starts_with(char::is_whitespace) {
        return None;
    }
    let trimmed = rest.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

pub fn filter_inited_sources(raw: &serde_json::Value) -> BTreeMap<String, Vec<String>> {
    let mut out = BTreeMap::new();
    let Some(sources) = raw.get("sources").and_then(serde_json::Value::as_object) else {
        return out;
    };
    for (platform, info) in sources {
        let code = platform.trim().to_ascii_lowercase();
        if !ALLOWED_PLATFORMS.contains(&code.as_str()) {
            continue;
        }
        let qualities = info
            .get("qualitys")
            .and_then(serde_json::Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(serde_json::Value::as_str)
                    .map(|s| s.trim().to_string())
                    .filter(|s| ALLOWED_QUALITIES.contains(&s.as_str()))
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        if !qualities.is_empty() {
            out.insert(code, qualities);
        }
    }
    out
}

pub fn quality_fallback_chain(requested: &str, supported: &[String]) -> Vec<String> {
    if supported.is_empty() {
        return Vec::new();
    }
    let target_idx = QUALITY_ORDER
        .iter()
        .position(|&q| q.eq_ignore_ascii_case(requested))
        .unwrap_or(1);
    let mut chain = Vec::new();
    for idx in (0..=target_idx).rev() {
        let q = QUALITY_ORDER[idx];
        if supported.iter().any(|s| s == q) {
            chain.push(q.to_string());
        }
    }
    if chain.is_empty() {
        for &q in QUALITY_ORDER {
            if supported.iter().any(|s| s == q) {
                chain.push(q.to_string());
            }
        }
    }
    chain
}
