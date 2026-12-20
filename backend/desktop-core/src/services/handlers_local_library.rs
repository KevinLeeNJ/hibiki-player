use super::{parse, ServiceHub, SvcRes};
use music_desktop_services::local_library::LocalLibraryAction;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RegisterParams {
    library_id: String,
    name: String,
    folders: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LibraryIdParams {
    library_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScanParams {
    library_id: String,
    #[serde(default)]
    full: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct QueryParams {
    library_id: String,
    #[serde(flatten)]
    action: LocalLibraryAction,
}

pub(super) async fn try_handle(
    hub: &Arc<ServiceHub>,
    method: &str,
    params: Option<Value>,
) -> Option<SvcRes> {
    let result = match method {
        "localLibraryRegister" => handle_register(hub, params),
        "localLibraryDelete" => handle_delete(hub, params),
        "localLibraryScan" => handle_scan(hub, params),
        "localLibraryScanStatus" => handle_scan_status(hub, params),
        "localLibraryQuery" => handle_query(hub, params).await,
        _ => return None,
    };
    Some(result)
}

fn handle_register(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: RegisterParams = parse(params)?;
    let folders = hub
        .local_library
        .register(&p.library_id, &p.name, &p.folders)
        .map_err(|e| ("SERVICE_ERROR", e.to_string()))?;
    Ok(json!({
        "method": "localLibraryRegister",
        "data": { "folders": folders },
    }))
}

fn handle_delete(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: LibraryIdParams = parse(params)?;
    hub.local_library
        .delete(&p.library_id)
        .map_err(|e| ("SERVICE_ERROR", e.to_string()))?;
    Ok(json!({
        "method": "localLibraryDelete",
        "data": { "ok": true },
    }))
}

fn handle_scan(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: ScanParams = parse(params)?;
    let status = hub
        .local_library
        .start_scan(p.library_id, p.full)
        .map_err(|e| ("SERVICE_ERROR", e.to_string()))?;
    Ok(json!({
        "method": "localLibraryScan",
        "data": status,
    }))
}

fn handle_scan_status(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: LibraryIdParams = parse(params)?;
    let status = hub.local_library.scan_status(&p.library_id);
    Ok(json!({
        "method": "localLibraryScanStatus",
        "data": status,
    }))
}

async fn handle_query(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: QueryParams = parse(params)?;
    let hub_clone = Arc::clone(hub);
    let data =
        tokio::task::spawn_blocking(move || hub_clone.local_library.query(&p.library_id, p.action))
            .await
            .map_err(|e| ("SERVICE_ERROR", format!("Local library task failed: {e}")))?
            .map_err(|e| ("SERVICE_ERROR", e.to_string()))?;
    Ok(json!({
        "method": "localLibraryQuery",
        "data": data,
    }))
}
