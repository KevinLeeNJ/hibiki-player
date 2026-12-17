use crate::paths::AppPaths;
use music_desktop_services::settings::SettingsStore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Arc;
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportDiagnosticsPayload {
    pub log_level: Option<String>,
    pub renderer_settings: Option<Value>,
    pub server: Option<Value>,
}

#[derive(Debug, Serialize)]
pub struct ExportDiagnosticsResult {
    pub canceled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

pub async fn export_diagnostics_archive(
    app: &AppHandle,
    paths: &AppPaths,
    settings: Option<Arc<SettingsStore>>,
    payload: ExportDiagnosticsPayload,
) -> Result<ExportDiagnosticsResult, String> {
    let default_name = "hibiki-diagnostics.zip";
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_file_name(default_name)
        .add_filter("Zip", &["zip"])
        .save_file(move |file_path| {
            let _ = tx.send(file_path);
        });

    let chosen = rx.await.ok().flatten();
    let Some(file_path) = chosen.and_then(|fp| fp.into_path().ok()) else {
        return Ok(ExportDiagnosticsResult {
            canceled: true,
            path: None,
        });
    };

    let diagnostics = json!({
        "app": {
            "name": "Hibiki",
            "version": app.package_info().version.to_string(),
        },
        "arch": std::env::consts::ARCH,
        "host": "tauri",
        "logLevel": payload.log_level,
        "os": std::env::consts::OS,
        "server": payload.server.map(sanitize_value),
        "settings": {
            "ignoreCors": settings.as_ref().and_then(|s| s.get("ignore_cors")),
            "ignoreSsl": settings.as_ref().and_then(|s| s.get("ignore_ssl")),
            "releaseChannel": settings.as_ref().and_then(|s| s.get("release_channel")),
        }
    });

    let mut entries: Vec<(String, Vec<u8>)> = Vec::new();
    entries.push((
        "diagnostics.json".into(),
        format!(
            "{}\n",
            serde_json::to_string_pretty(&diagnostics).unwrap_or_default()
        )
        .into_bytes(),
    ));

    let config_path = paths.user_data_dir.join("config.json");
    if let Ok(raw) = std::fs::read_to_string(&config_path) {
        if let Ok(parsed) = serde_json::from_str::<Value>(&raw) {
            let clean = sanitize_value(parsed);
            entries.push((
                "main-config.json".into(),
                format!(
                    "{}\n",
                    serde_json::to_string_pretty(&clean).unwrap_or_default()
                )
                .into_bytes(),
            ));
        }
    }

    if let Some(renderer) = payload.renderer_settings {
        let clean = sanitize_value(renderer);
        entries.push((
            "renderer-settings.json".into(),
            format!(
                "{}\n",
                serde_json::to_string_pretty(&clean).unwrap_or_default()
            )
            .into_bytes(),
        ));
    }

    collect_log_files(&paths.logs_dir, &mut entries);

    let zip_bytes = create_store_zip(&entries);
    std::fs::write(&file_path, zip_bytes).map_err(|e| format!("Failed writing archive: {e}"))?;

    Ok(ExportDiagnosticsResult {
        canceled: false,
        path: Some(file_path.to_string_lossy().to_string()),
    })
}

fn collect_log_files(logs_dir: &Path, entries: &mut Vec<(String, Vec<u8>)>) {
    let Ok(read_dir) = std::fs::read_dir(logs_dir) else {
        return;
    };
    for entry in read_dir.flatten() {
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) == Some("log") {
            if let Ok(data) = std::fs::read(&path) {
                let name = path
                    .file_name()
                    .map(|n| format!("logs/{}", n.to_string_lossy()))
                    .unwrap_or_else(|| "logs/app.log".into());
                entries.push((name, data));
            }
        }
    }
}

pub fn sanitize_value(value: Value) -> Value {
    match value {
        Value::Object(map) => {
            let mut out = serde_json::Map::new();
            for (k, v) in map {
                let lower = k.to_ascii_lowercase();
                if lower.contains("password")
                    || lower.contains("token")
                    || lower.contains("credential")
                    || lower.contains("secret")
                    || lower == "server"
                {
                    out.insert(k, Value::String("[REDACTED]".into()));
                } else {
                    out.insert(k, sanitize_value(v));
                }
            }
            Value::Object(out)
        }
        Value::Array(items) => Value::Array(items.into_iter().map(sanitize_value).collect()),
        other => other,
    }
}

pub fn create_store_zip(entries: &[(String, Vec<u8>)]) -> Vec<u8> {
    let mut local_parts: Vec<u8> = Vec::new();
    let mut central_parts: Vec<u8> = Vec::new();

    for (name, data) in entries {
        let name_bytes = name.as_bytes();
        let crc = crc32(data);
        let size = data.len() as u32;
        let offset = local_parts.len() as u32;

        // Local file header
        local_parts.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        local_parts.extend_from_slice(&20u16.to_le_bytes());
        local_parts.extend_from_slice(&0x0800u16.to_le_bytes());
        local_parts.extend_from_slice(&0u16.to_le_bytes());
        local_parts.extend_from_slice(&0u16.to_le_bytes());
        local_parts.extend_from_slice(&0u16.to_le_bytes());
        local_parts.extend_from_slice(&crc.to_le_bytes());
        local_parts.extend_from_slice(&size.to_le_bytes());
        local_parts.extend_from_slice(&size.to_le_bytes());
        local_parts.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        local_parts.extend_from_slice(&0u16.to_le_bytes());
        local_parts.extend_from_slice(name_bytes);
        local_parts.extend_from_slice(data);

        // Central directory header
        central_parts.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        central_parts.extend_from_slice(&20u16.to_le_bytes());
        central_parts.extend_from_slice(&20u16.to_le_bytes());
        central_parts.extend_from_slice(&0x0800u16.to_le_bytes());
        central_parts.extend_from_slice(&0u16.to_le_bytes());
        central_parts.extend_from_slice(&0u16.to_le_bytes());
        central_parts.extend_from_slice(&0u16.to_le_bytes());
        central_parts.extend_from_slice(&crc.to_le_bytes());
        central_parts.extend_from_slice(&size.to_le_bytes());
        central_parts.extend_from_slice(&size.to_le_bytes());
        central_parts.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        central_parts.extend_from_slice(&0u16.to_le_bytes());
        central_parts.extend_from_slice(&0u16.to_le_bytes());
        central_parts.extend_from_slice(&0u16.to_le_bytes());
        central_parts.extend_from_slice(&0u16.to_le_bytes());
        central_parts.extend_from_slice(&0u32.to_le_bytes());
        central_parts.extend_from_slice(&offset.to_le_bytes());
        central_parts.extend_from_slice(name_bytes);
    }

    let cd_offset = local_parts.len() as u32;
    let cd_size = central_parts.len() as u32;
    let count = entries.len() as u16;

    let mut out = Vec::with_capacity(local_parts.len() + central_parts.len() + 22);
    out.extend_from_slice(&local_parts);
    out.extend_from_slice(&central_parts);
    out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&cd_size.to_le_bytes());
    out.extend_from_slice(&cd_offset.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out
}

fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xffff_ffffu32;
    for &b in bytes {
        crc ^= b as u32;
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xedb8_8320 & mask);
        }
    }
    !crc
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_valid_zip_header_and_redacts_secrets() {
        let zip = create_store_zip(&[("a.txt".into(), b"hello".to_vec())]);
        assert_eq!(&zip[0..4], &0x0403_4b50u32.to_le_bytes());
        let cleaned = sanitize_value(json!({ "password": "abc", "token": "xyz", "name": "ok" }));
        assert_eq!(cleaned["password"], "[REDACTED]");
        assert_eq!(cleaned["token"], "[REDACTED]");
        assert_eq!(cleaned["name"], "ok");
    }
}
