use super::{parse, ServiceHub, SvcRes};
use crate::events::BackendEvent;
use music_desktop_services::autodiscover::discover_servers;
use music_desktop_services::mpris::{MprisService, MprisStateUpdate};
use serde_json::{json, Value};
use std::sync::Arc;

pub async fn try_handle(
    hub: &Arc<ServiceHub>,
    method: &str,
    params: Option<Value>,
) -> Option<SvcRes> {
    if method == "autodiscover" {
        return Some(handle_autodiscover(params).await);
    }
    if method.starts_with("mpris") {
        return Some(handle_mpris(hub, method, params).await);
    }
    None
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
