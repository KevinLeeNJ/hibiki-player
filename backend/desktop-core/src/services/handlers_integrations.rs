use super::{parse, ServiceHub, SvcRes};
use crate::events::BackendEvent;
use music_desktop_services::autodiscover::discover_servers;
use music_desktop_services::discord_rpc::DiscordActivityInput;
use music_desktop_services::mpris::{MprisService, MprisStateUpdate};
use music_desktop_services::remote::protocol::{RemoteAccentColor, RemoteConfig, RemoteQueueState};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;

pub async fn try_handle(
    hub: &Arc<ServiceHub>,
    method: &str,
    params: Option<Value>,
) -> Option<SvcRes> {
    if method.starts_with("remote") {
        return Some(handle_remote(hub, method, params).await);
    }
    if method.starts_with("discordRpc") {
        return Some(handle_discord(hub, method, params).await);
    }
    if method == "autodiscover" {
        return Some(handle_autodiscover(params).await);
    }
    if method.starts_with("mpris") {
        return Some(handle_mpris(hub, method, params).await);
    }
    None
}

async fn handle_remote(hub: &Arc<ServiceHub>, method: &str, params: Option<Value>) -> SvcRes {
    match method {
        "remoteConfigure" => {
            let cfg: RemoteConfig = parse(params)?;
            match hub.remote.apply_config(cfg).await {
                Ok(_) => Ok(json!({ "method": method, "error": Value::Null })),
                Err(err) => Ok(json!({ "method": method, "error": err.to_string() })),
            }
        }
        "remoteShutdown" => {
            let code = params
                .and_then(|v| v.get("closeCode").and_then(Value::as_u64))
                .unwrap_or(4000) as u16;
            hub.remote.shutdown(code);
            Ok(json!({ "method": method }))
        }
        "remoteGetClientCount" => Ok(json!({
            "method": method,
            "count": hub.remote.active_client_count(),
        })),
        "remoteSetPort" => {
            #[derive(Deserialize)]
            struct Req {
                port: u16,
            }
            let req: Req = parse(params)?;
            hub.remote.set_port(req.port);
            Ok(json!({ "method": method }))
        }
        "remoteSetUsername" => {
            #[derive(Deserialize)]
            struct Req {
                username: String,
            }
            let req: Req = parse(params)?;
            hub.remote.set_username(req.username);
            Ok(json!({ "method": method }))
        }
        "remoteSetPassword" => {
            #[derive(Deserialize)]
            struct Req {
                password: String,
            }
            let req: Req = parse(params)?;
            hub.remote.set_password(req.password);
            Ok(json!({ "method": method }))
        }
        "remoteUpdateState" => {
            #[derive(Deserialize)]
            struct Req {
                field: String,
                event: String,
                value: Value,
            }
            let req: Req = parse(params)?;
            hub.remote
                .update_state_field(&req.field, &req.event, req.value);
            Ok(json!({ "method": method }))
        }
        "remoteUpdateSong" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                song: Option<Value>,
                image_url: Option<String>,
            }
            let req: Req = parse(params)?;
            hub.remote.update_song(req.song, req.image_url);
            Ok(json!({ "method": method }))
        }
        "remoteUpdateFavorite" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                favorite: bool,
                server_id: String,
                ids: Vec<String>,
            }
            let req: Req = parse(params)?;
            hub.remote
                .update_favorite(req.favorite, &req.server_id, &req.ids);
            Ok(json!({ "method": method }))
        }
        "remoteUpdateRating" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                rating: f64,
                server_id: String,
                ids: Vec<String>,
            }
            let req: Req = parse(params)?;
            hub.remote
                .update_rating(req.rating, &req.server_id, &req.ids);
            Ok(json!({ "method": method }))
        }
        "remoteUpdateQueue" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                current_unique_id: Option<String>,
                items: Option<Vec<Value>>,
            }
            let req: Req = parse(params)?;
            match req.items {
                Some(items) => hub.remote.update_queue(RemoteQueueState {
                    current_unique_id: req.current_unique_id,
                    items,
                }),
                None => hub.remote.update_queue_current(req.current_unique_id),
            }
            Ok(json!({ "method": method }))
        }
        "remoteUpdateRadioStatus" => {
            let status: Value = params.unwrap_or(json!({ "isActive": false }));
            hub.remote.update_radio_status(status);
            Ok(json!({ "method": method }))
        }
        "remoteUpdateConfirmQueueChanges" => {
            #[derive(Deserialize)]
            struct Req {
                enabled: bool,
            }
            let req: Req = parse(params)?;
            hub.remote.update_confirm_queue_changes(req.enabled);
            Ok(json!({ "method": method }))
        }
        "remoteUpdateAccentColor" => {
            let color: RemoteAccentColor = parse(params)?;
            hub.remote.update_accent_color(color);
            Ok(json!({ "method": method }))
        }
        "remoteRespond" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Req {
                request_id: String,
                event: String,
                data: Value,
            }
            let req: Req = parse(params)?;
            hub.remote
                .respond_to_request(&req.request_id, &req.event, req.data);
            Ok(json!({ "method": method }))
        }
        _ => Err(("UNSUPPORTED_METHOD", "Unsupported remote method".into())),
    }
}

async fn handle_discord(hub: &Arc<ServiceHub>, method: &str, params: Option<Value>) -> SvcRes {
    let discord = Arc::clone(&hub.discord);
    match method {
        "discordRpcInitialize" => {
            let client_id = params
                .as_ref()
                .and_then(|v| v.get("clientId"))
                .and_then(Value::as_str)
                .map(str::to_string);
            tokio::task::spawn_blocking(move || discord.initialize(client_id.as_deref()))
                .await
                .map_err(|e| ("DISCORD_ERROR", e.to_string()))?
                .map_err(|e| ("DISCORD_ERROR", e.to_string()))?;
            Ok(json!({ "method": method }))
        }
        "discordRpcIsConnected" => Ok(json!({
            "method": method,
            "connected": discord.is_connected(),
        })),
        "discordRpcSetActivity" => {
            let activity: DiscordActivityInput = parse(params)?;
            let _ = tokio::task::spawn_blocking(move || discord.set_activity(&activity)).await;
            Ok(json!({ "method": method }))
        }
        "discordRpcClearActivity" => {
            let _ = tokio::task::spawn_blocking(move || discord.clear_activity()).await;
            Ok(json!({ "method": method }))
        }
        "discordRpcQuit" => {
            let _ = tokio::task::spawn_blocking(move || discord.quit()).await;
            Ok(json!({ "method": method }))
        }
        _ => Err(("UNSUPPORTED_METHOD", "Unsupported discord method".into())),
    }
}

async fn handle_autodiscover(params: Option<Value>) -> SvcRes {
    let timeout_ms = params
        .as_ref()
        .and_then(|v| v.get("timeoutMs"))
        .and_then(Value::as_u64);
    let servers = discover_servers(timeout_ms)
        .await
        .map_err(|e| ("SERVICE_ERROR", e.to_string()))?;
    Ok(json!({ "method": "autodiscover", "servers": servers }))
}

async fn handle_mpris(hub: &Arc<ServiceHub>, method: &str, params: Option<Value>) -> SvcRes {
    match method {
        "mprisInit" => {
            let ev_tx = hub.event_tx.clone();
            let svc = MprisService::start(Arc::new(move |action| {
                if let Ok(val) = serde_json::to_value(action) {
                    ev_tx(BackendEvent::MprisAction { action: val });
                }
            }))
            .await;
            *hub.mpris.lock() = Some(Arc::new(svc));
            Ok(json!({ "method": method }))
        }
        "mprisUpdate" => {
            let patch: MprisStateUpdate = parse(params)?;
            if let Some(svc) = hub.mpris.lock().clone() {
                svc.update(patch);
            }
            Ok(json!({ "method": method }))
        }
        _ => Err(("UNSUPPORTED_METHOD", "Unsupported mpris method".into())),
    }
}
