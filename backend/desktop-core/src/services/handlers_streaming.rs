use super::{parse, ServiceHub, SvcRes};
use music_desktop_services::streaming::{MetadataEnrichRequest, StreamingSearchRequest};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BiliPagesParams {
    bvid: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BiliPlayUrlParams {
    bvid: String,
    #[serde(default)]
    cid: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BiliQrPollParams {
    qrcode_key: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BiliAuthStatusParams {
    #[serde(default)]
    refresh: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UserSourceImportParams {
    script: String,
    #[serde(default = "default_true")]
    activate: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UserSourceIdParams {
    #[serde(default)]
    id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UserSourceDeleteParams {
    id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResolveUrlParams {
    platform: String,
    #[serde(default)]
    bvid: Option<String>,
    #[serde(default)]
    cid: Option<u64>,
    #[serde(default = "default_quality")]
    quality: String,
    #[serde(default)]
    music_info: Value,
}

fn default_true() -> bool {
    true
}

fn default_quality() -> String {
    "320k".into()
}

pub(super) async fn try_handle(
    hub: &Arc<ServiceHub>,
    method: &str,
    params: Option<Value>,
) -> Option<SvcRes> {
    let res = match method {
        "streamingSearch" => handle_search(hub, params).await,
        "streamingBiliPages" => handle_bili_pages(hub, params).await,
        "streamingBiliRelated" => handle_bili_related(hub, params).await,
        "streamingBiliPlayUrl" => handle_bili_play_url(hub, params).await,
        "streamingBiliQrGenerate" => handle_bili_qr_generate(hub).await,
        "streamingBiliQrPoll" => handle_bili_qr_poll(hub, params).await,
        "streamingBiliAuthStatus" => handle_bili_auth_status(hub, params).await,
        "streamingBiliAuthLogout" => handle_bili_auth_logout(hub),
        "streamingResolveUrl" => handle_resolve_url(hub, params).await,
        "userSourceList" => handle_user_source_list(hub),
        "userSourceImport" => handle_user_source_import(hub, params).await,
        "userSourceActivate" => handle_user_source_activate(hub, params).await,
        "userSourceDelete" => handle_user_source_delete(hub, params),
        "userSourceStatus" => handle_user_source_status(hub),
        "metadataEnrich" => handle_enrich(hub, params).await,
        "metadataCacheClear" => handle_clear_cache(hub),
        _ => return None,
    };
    Some(res)
}

async fn handle_resolve_url(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: ResolveUrlParams = parse(params)?;
    let code = p.platform.trim().to_ascii_lowercase();
    if code == "bili" || code == "bilibili" {
        let bvid = p
            .bvid
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .ok_or(("INVALID_REQUEST", "bvid is required for bilibili".into()))?;
        let play = hub
            .streaming
            .bilibili_play_url(bvid, p.cid)
            .await
            .map_err(|e| ("SERVICE_ERROR", e))?;
        let mut headers = HashMap::new();
        headers.insert("Referer", "https://www.bilibili.com/");
        return Ok(json!({
            "method": "streamingResolveUrl",
            "data": {
                "url": play.url,
                "backupUrls": play.backup_urls,
                "headers": headers,
                "quality": play.quality_label,
                "source": "bilibili",
            }
        }));
    }

    let svc = hub.user_source.clone();
    let quality = p.quality;
    let music_info = p.music_info;
    let resolved =
        tokio::task::spawn_blocking(move || svc.resolve_music_url(&code, &quality, music_info))
            .await
            .map_err(|e| ("SERVICE_ERROR", e.to_string()))?
            .map_err(|e| ("SERVICE_ERROR", e))?;

    Ok(json!({
        "method": "streamingResolveUrl",
        "data": {
            "url": resolved.url,
            "backupUrls": [],
            "headers": {},
            "quality": resolved.quality,
            "source": "lx",
        }
    }))
}

fn handle_user_source_list(hub: &Arc<ServiceHub>) -> SvcRes {
    let items = hub.user_source.list().map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({
        "method": "userSourceList",
        "data": { "items": items },
    }))
}

async fn handle_user_source_import(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: UserSourceImportParams = parse(params)?;
    let svc = hub.user_source.clone();
    let item = tokio::task::spawn_blocking(move || svc.import_script(&p.script, p.activate))
        .await
        .map_err(|e| ("SERVICE_ERROR", e.to_string()))?
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({
        "method": "userSourceImport",
        "data": item,
    }))
}

async fn handle_user_source_activate(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: UserSourceIdParams = parse(params)?;
    let svc = hub.user_source.clone();
    let status = tokio::task::spawn_blocking(move || svc.activate(p.id.as_deref()))
        .await
        .map_err(|e| ("SERVICE_ERROR", e.to_string()))?
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({
        "method": "userSourceActivate",
        "data": status,
    }))
}

fn handle_user_source_delete(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: UserSourceDeleteParams = parse(params)?;
    let deleted = hub
        .user_source
        .delete(&p.id)
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({
        "method": "userSourceDelete",
        "data": { "deleted": deleted },
    }))
}

fn handle_user_source_status(hub: &Arc<ServiceHub>) -> SvcRes {
    let status = hub.user_source.status();
    Ok(json!({
        "method": "userSourceStatus",
        "data": status,
    }))
}

async fn handle_bili_play_url(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: BiliPlayUrlParams = parse(params)?;
    let data = hub
        .streaming
        .bilibili_play_url(&p.bvid, p.cid)
        .await
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({
        "method": "streamingBiliPlayUrl",
        "data": data,
    }))
}

async fn handle_bili_qr_generate(hub: &Arc<ServiceHub>) -> SvcRes {
    let data = hub
        .streaming
        .bilibili_qr_generate()
        .await
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({
        "method": "streamingBiliQrGenerate",
        "data": data,
    }))
}

async fn handle_bili_qr_poll(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: BiliQrPollParams = parse(params)?;
    let data = hub
        .streaming
        .bilibili_qr_poll(&p.qrcode_key)
        .await
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({
        "method": "streamingBiliQrPoll",
        "data": data,
    }))
}

async fn handle_bili_auth_status(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let refresh = params
        .and_then(|v| serde_json::from_value::<BiliAuthStatusParams>(v).ok())
        .is_some_and(|p| p.refresh);
    let data = hub.streaming.bilibili_auth_status(refresh).await;
    Ok(json!({
        "method": "streamingBiliAuthStatus",
        "data": data,
    }))
}

fn handle_bili_auth_logout(hub: &Arc<ServiceHub>) -> SvcRes {
    hub.streaming.bilibili_auth_logout();
    Ok(json!({
        "method": "streamingBiliAuthLogout",
        "data": { "ok": true },
    }))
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

async fn handle_bili_related(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: BiliPagesParams = parse(params)?;
    let items = hub
        .streaming
        .bilibili_related(&p.bvid)
        .await
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({
        "method": "streamingBiliRelated",
        "data": { "items": items },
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
