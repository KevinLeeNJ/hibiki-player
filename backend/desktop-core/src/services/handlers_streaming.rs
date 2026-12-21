use super::{parse, ServiceHub, SvcRes};
use music_desktop_services::streaming::{MetadataEnrichRequest, StreamingSearchRequest};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BiliPagesParams {
    bvid: String,
}

pub(super) async fn try_handle(
    hub: &Arc<ServiceHub>,
    method: &str,
    params: Option<Value>,
) -> Option<SvcRes> {
    let res = match method {
        "streamingSearch" => handle_search(hub, params).await,
        "streamingBiliPages" => handle_bili_pages(hub, params).await,
        "metadataEnrich" => handle_enrich(hub, params).await,
        "metadataCacheClear" => handle_clear_cache(hub),
        _ => return None,
    };
    Some(res)
}

async fn handle_search(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let req: StreamingSearchRequest = parse(params)?;
    let data = hub.streaming.search(req).await;
    Ok(json!({
        "method": "streamingSearch",
        "data": data,
    }))
}

async fn handle_bili_pages(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: BiliPagesParams = parse(params)?;
    let pages = hub
        .streaming
        .bilibili_pages(&p.bvid)
        .await
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({
        "method": "streamingBiliPages",
        "data": { "pages": pages },
    }))
}

async fn handle_enrich(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let req: MetadataEnrichRequest = parse(params)?;
    let data = hub.streaming.enrich_metadata(req).await;
    Ok(json!({
        "method": "metadataEnrich",
        "data": data,
    }))
}

fn handle_clear_cache(hub: &Arc<ServiceHub>) -> SvcRes {
    hub.streaming
        .clear_metadata_cache()
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({
        "method": "metadataCacheClear",
        "data": { "ok": true },
    }))
}
