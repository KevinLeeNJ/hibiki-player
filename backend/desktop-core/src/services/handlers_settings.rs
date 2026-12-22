use super::{parse, ServiceHub, SvcRes};
use crate::events::BackendEvent;
use music_desktop_services::custom_themes::{load_themes_from_disk, CustomThemesWatcher};
use music_desktop_services::settings::{
    keyring_password_get, keyring_password_remove, keyring_password_set, read_custom_css,
    save_custom_css, CustomCssWatcher, SettingsStore,
};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::path::PathBuf;
use std::sync::Arc;

pub async fn try_handle(
    hub: &Arc<ServiceHub>,
    method: &str,
    params: Option<Value>,
) -> Option<SvcRes> {
    if method.starts_with("settings")
        || method.starts_with("password")
        || method.starts_with("customCss")
    {
        return Some(handle_settings(hub, method, params).await);
    }
    if method.starts_with("customThemes") {
        return Some(handle_themes(hub, method, params));
    }
    None
}

async fn handle_settings(hub: &Arc<ServiceHub>, method: &str, params: Option<Value>) -> SvcRes {
    match method {
        "settingsInit" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                store_dir: PathBuf,
                #[serde(default)]
                defaults: Map<String, Value>,
            }
            let req: Req = parse(params)?;
            let store = Arc::new(
                SettingsStore::open(&req.store_dir, req.defaults)
                    .map_err(|e| ("SERVICE_ERROR", e.to_string()))?,
            );
            hub.streaming.set_settings_store(store.clone());
            *hub.settings.lock() = Some(store);
            *hub.store_dir.lock() = Some(req.store_dir.clone());

            let ev_tx = hub.event_tx.clone();
            if let Ok(watcher) = CustomCssWatcher::start(
                req.store_dir,
                Arc::new(move |payload| {
                    ev_tx(BackendEvent::CustomCssUpdated {
                        content: payload.content,
                        exists: payload.exists,
                        path: payload.path,
                    });
                }),
            ) {
                *hub.css_watcher.lock() = Some(watcher);
            }
            Ok(json!({ "method": method }))
        }
        "settingsGet" => {
            #[derive(Deserialize)]
            struct Req {
                property: String,
            }
            let req: Req = parse(params)?;
            let store = hub
                .settings
                .lock()
                .clone()
                .ok_or(("NOT_INITIALIZED", "Settings store not initialized".into()))?;
            Ok(json!({ "method": method, "value": store.get(&req.property) }))
        }
        "settingsSet" => {
            #[derive(Deserialize)]
            struct Req {
                property: String,
                value: Value,
            }
            let req: Req = parse(params)?;
            let store = hub
                .settings
                .lock()
                .clone()
                .ok_or(("NOT_INITIALIZED", "Settings store not initialized".into()))?;
            store
                .set(&req.property, req.value)
                .map_err(|e| ("SERVICE_ERROR", e.to_string()))?;
            Ok(json!({ "method": method }))
        }
        "settingsDelete" => {
            #[derive(Deserialize)]
            struct Req {
                property: String,
            }
            let req: Req = parse(params)?;
            let store = hub
                .settings
                .lock()
                .clone()
                .ok_or(("NOT_INITIALIZED", "Settings store not initialized".into()))?;
            store
                .delete(&req.property)
                .map_err(|e| ("SERVICE_ERROR", e.to_string()))?;
            Ok(json!({ "method": method }))
        }
        "passwordGet" => {
            #[derive(Deserialize)]
            struct Req {
                server: String,
            }
            let req: Req = parse(params)?;
            let val = tokio::task::spawn_blocking(move || keyring_password_get(&req.server))
                .await
                .map_err(|e| ("SERVICE_ERROR", e.to_string()))?
                .ok()
                .flatten();
            Ok(json!({ "method": method, "password": val }))
        }
        "passwordSet" => {
            #[derive(Deserialize)]
            struct Req {
                password: String,
                server: String,
            }
            let req: Req = parse(params)?;
            let saved = tokio::task::spawn_blocking(move || {
                keyring_password_set(&req.server, &req.password)
            })
            .await
            .map_err(|e| ("SERVICE_ERROR", e.to_string()))?
            .unwrap_or(false);
            Ok(json!({ "method": method, "saved": saved }))
        }
        "passwordRemove" => {
            #[derive(Deserialize)]
            struct Req {
                server: String,
            }
            let req: Req = parse(params)?;
            let _ = tokio::task::spawn_blocking(move || keyring_password_remove(&req.server)).await;
            Ok(json!({ "method": method }))
        }
        "customCssGet" => {
            let dir = hub
                .store_dir
                .lock()
                .clone()
                .ok_or(("NOT_INITIALIZED", "Settings store not initialized".into()))?;
            Ok(json!({ "method": method, "data": read_custom_css(&dir) }))
        }
        "customCssSave" => {
            #[derive(Deserialize)]
            struct Req {
                content: String,
            }
            let req: Req = parse(params)?;
            let dir = hub
                .store_dir
                .lock()
                .clone()
                .ok_or(("NOT_INITIALIZED", "Settings store not initialized".into()))?;
            let payload = save_custom_css(&dir, &req.content)
                .map_err(|e| ("SERVICE_ERROR", e.to_string()))?;
            (hub.event_tx)(BackendEvent::CustomCssUpdated {
                content: payload.content.clone(),
                exists: payload.exists,
                path: payload.path.clone(),
            });
            Ok(json!({ "method": method, "data": payload }))
        }
        _ => Err(("UNSUPPORTED_METHOD", "Unsupported settings method".into())),
    }
}

fn handle_themes(hub: &Arc<ServiceHub>, method: &str, params: Option<Value>) -> SvcRes {
    match method {
        "customThemesInit" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                themes_dir: PathBuf,
            }
            let req: Req = parse(params)?;
            *hub.themes_dir.lock() = Some(req.themes_dir.clone());
            let themes = load_themes_from_disk(&req.themes_dir)
                .map_err(|e| ("SERVICE_ERROR", e.to_string()))?;
            let ev_tx = hub.event_tx.clone();
            if let Ok(watcher) = CustomThemesWatcher::start(
                req.themes_dir,
                Arc::new(move |updated| {
                    let vals = updated
                        .into_iter()
                        .filter_map(|t| serde_json::to_value(t).ok())
                        .collect();
                    ev_tx(BackendEvent::CustomThemesUpdated { themes: vals });
                }),
            ) {
                *hub.themes_watcher.lock() = Some(watcher);
            }
            Ok(json!({ "method": method, "themes": themes }))
        }
        "customThemesGet" | "customThemesReload" => {
            let dir = hub
                .themes_dir
                .lock()
                .clone()
                .ok_or(("NOT_INITIALIZED", "Themes dir not initialized".into()))?;
            let themes =
                load_themes_from_disk(&dir).map_err(|e| ("SERVICE_ERROR", e.to_string()))?;
            if method == "customThemesReload" {
                let vals = themes
                    .iter()
                    .filter_map(|t| serde_json::to_value(t).ok())
                    .collect();
                (hub.event_tx)(BackendEvent::CustomThemesUpdated { themes: vals });
            }
            Ok(json!({ "method": method, "themes": themes }))
        }
        _ => Err(("UNSUPPORTED_METHOD", "Unsupported themes method".into())),
    }
}
