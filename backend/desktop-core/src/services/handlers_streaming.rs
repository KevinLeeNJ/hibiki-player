use super::{parse, ServiceHub, SvcRes};
use music_desktop_services::streaming::{
    MetadataCachedGenresRequest, MetadataEnrichRequest, StreamingAlbumDetailRequest,
    StreamingArtistAlbumsRequest, StreamingArtistDetailRequest, StreamingArtistRequest,
    StreamingPlatform, StreamingScrobbleRequest, StreamingSearchRequest, StreamingSimilarRequest,
};
use serde::Deserialize;
use serde_json::{json, Value};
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
struct PlatformParams {
    platform: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct QrGenerateParams {
    platform: String,
    #[serde(default)]
    channel: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct QrPollParams {
    platform: String,
    qrcode_key: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AuthStatusParams {
    #[serde(default)]
    platform: Option<String>,
    #[serde(default)]
    refresh: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResolveUrlParams {
    platform: String,
    #[serde(default)]
    id: String,
    #[serde(default)]
    bvid: Option<String>,
    #[serde(default)]
    cid: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PlaylistTracksParams {
    platform: String,
    playlist_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PlaylistCreateParams {
    platform: String,
    name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PlaylistRenameParams {
    platform: String,
    playlist_id: String,
    name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PlaylistMutateTracksParams {
    platform: String,
    playlist_id: String,
    track_ids: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TrackLikeParams {
    platform: String,
    track_id: String,
    like: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DailyRecommendParams {
    #[serde(default)]
    platforms: Option<Vec<StreamingPlatform>>,
}

fn parse_platform(raw: &str) -> Result<StreamingPlatform, (&'static str, String)> {
    StreamingPlatform::from_code(raw)
        .ok_or_else(|| ("INVALID_REQUEST", format!("Unknown platform: {raw}")))
}

pub(super) async fn handle(hub: &Arc<ServiceHub>, method: &str, params: Option<Value>) -> SvcRes {
    match method {
        "streamingSearch" => Ok(
            json!({ "data": hub.streaming.search(parse::<StreamingSearchRequest>(params)?).await }),
        ),
        "streamingSimilarSongs" => Ok(
            json!({ "data": hub.streaming.similar_songs(parse::<StreamingSimilarRequest>(params)?).await }),
        ),
        "streamingArtistTopSongs" => Ok(
            json!({ "data": hub.streaming.artist_top_songs(parse::<StreamingArtistRequest>(params)?).await }),
        ),
        "streamingRelatedArtists" => Ok(
            json!({ "data": hub.streaming.related_artists(parse::<StreamingArtistRequest>(params)?).await }),
        ),
        "streamingArtistDetail" => Ok(
            json!({ "data": hub.streaming.artist_detail(parse::<StreamingArtistDetailRequest>(params)?).await }),
        ),
        "streamingArtistAlbums" => Ok(
            json!({ "data": hub.streaming.artist_albums(parse::<StreamingArtistAlbumsRequest>(params)?).await }),
        ),
        "streamingAlbumDetail" => Ok(
            json!({ "data": hub.streaming.album_detail(parse::<StreamingAlbumDetailRequest>(params)?).await }),
        ),
        "streamingBiliPages" => handle_bili_pages(hub, params).await,
        "streamingBiliRelated" => handle_bili_related(hub, params).await,
        "streamingBiliPlayUrl" => handle_bili_play_url(hub, params).await,
        "streamingQrGenerate" => handle_qr_generate(hub, params).await,
        "streamingQrPoll" => handle_qr_poll(hub, params).await,
        "streamingAuthStatus" => handle_auth_status(hub, params).await,
        "streamingAuthLogout" => handle_auth_logout(hub, params),
        "streamingResolveUrl" => handle_resolve_url(hub, params).await,
        "streamingAccountPlaylists" => handle_account_playlists(hub, params).await,
        "streamingPlaylistTracks" => handle_playlist_tracks(hub, params).await,
        "streamingPlaylistCreate" => handle_playlist_create(hub, params).await,
        "streamingPlaylistRename" => handle_playlist_rename(hub, params).await,
        "streamingPlaylistDelete" => handle_playlist_delete(hub, params).await,
        "streamingPlaylistAddTracks" => handle_playlist_add_tracks(hub, params).await,
        "streamingPlaylistRemoveTracks" => handle_playlist_remove_tracks(hub, params).await,
        "streamingTrackLike" => handle_track_like(hub, params).await,
        "streamingDailyRecommend" => handle_daily_recommend(hub, params).await,
        "streamingScrobble" => handle_scrobble(hub, params).await,
        "metadataEnrich" => Ok(
            json!({ "data": hub.streaming.enrich_metadata(parse::<MetadataEnrichRequest>(params)?).await }),
        ),
        "metadataGetCachedGenres" => Ok(
            json!({ "data": hub.streaming.cached_genres_batch(parse::<MetadataCachedGenresRequest>(params)?) }),
        ),
        "metadataCacheClear" => {
            hub.streaming
                .clear_metadata_cache()
                .map_err(|e| ("SERVICE_ERROR", e))?;
            Ok(json!({ "data": { "ok": true } }))
        }
        _ => Err(("UNSUPPORTED_METHOD", "Unsupported method".into())),
    }
}

async fn handle_resolve_url(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: ResolveUrlParams = parse(params)?;
    let platform = parse_platform(&p.platform)?;
    let target_id = if p.id.trim().is_empty() {
        p.bvid.as_deref().unwrap_or("")
    } else {
        p.id.as_str()
    };
    let data = hub
        .streaming
        .resolve_play_url(platform, target_id, p.bvid.as_deref(), p.cid)
        .await
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({ "data": data }))
}

async fn handle_qr_generate(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: QrGenerateParams = parse(params)?;
    let data = hub
        .streaming
        .qr_generate(parse_platform(&p.platform)?, p.channel.as_deref())
        .await
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({ "data": data }))
}

async fn handle_qr_poll(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: QrPollParams = parse(params)?;
    let data = hub
        .streaming
        .qr_poll(parse_platform(&p.platform)?, &p.qrcode_key)
        .await
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({ "data": data }))
}

async fn handle_auth_status(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p = params
        .and_then(|v| serde_json::from_value::<AuthStatusParams>(v).ok())
        .unwrap_or(AuthStatusParams {
            platform: None,
            refresh: false,
        });
    let platform = p.platform.as_deref().map(parse_platform).transpose()?;
    let statuses = hub.streaming.auth_status(platform, p.refresh).await;
    Ok(json!({ "data": statuses }))
}

fn handle_auth_logout(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: PlatformParams = parse(params)?;
    hub.streaming.auth_logout(parse_platform(&p.platform)?);
    Ok(json!({ "data": { "ok": true } }))
}

async fn handle_account_playlists(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: PlatformParams = parse(params)?;
    let items = hub
        .streaming
        .account_playlists(parse_platform(&p.platform)?)
        .await
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({ "data": { "items": items } }))
}

async fn handle_playlist_tracks(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: PlaylistTracksParams = parse(params)?;
    let data = hub
        .streaming
        .playlist_tracks(parse_platform(&p.platform)?, &p.playlist_id)
        .await
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({ "data": data }))
}

async fn handle_playlist_create(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: PlaylistCreateParams = parse(params)?;
    let data = hub
        .streaming
        .create_playlist(parse_platform(&p.platform)?, &p.name)
        .await
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({ "data": data }))
}

async fn handle_playlist_rename(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: PlaylistRenameParams = parse(params)?;
    hub.streaming
        .rename_playlist(parse_platform(&p.platform)?, &p.playlist_id, &p.name)
        .await
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({ "data": { "ok": true } }))
}

async fn handle_playlist_delete(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: PlaylistTracksParams = parse(params)?;
    hub.streaming
        .delete_playlist(parse_platform(&p.platform)?, &p.playlist_id)
        .await
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({ "data": { "ok": true } }))
}

async fn handle_playlist_add_tracks(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: PlaylistMutateTracksParams = parse(params)?;
    hub.streaming
        .add_playlist_tracks(parse_platform(&p.platform)?, &p.playlist_id, &p.track_ids)
        .await
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({ "data": { "ok": true } }))
}

async fn handle_playlist_remove_tracks(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: PlaylistMutateTracksParams = parse(params)?;
    hub.streaming
        .remove_playlist_tracks(parse_platform(&p.platform)?, &p.playlist_id, &p.track_ids)
        .await
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({ "data": { "ok": true } }))
}

async fn handle_track_like(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: TrackLikeParams = parse(params)?;
    hub.streaming
        .like_track(parse_platform(&p.platform)?, &p.track_id, p.like)
        .await
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({ "data": { "ok": true } }))
}

async fn handle_daily_recommend(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let platforms = params
        .and_then(|v| serde_json::from_value::<DailyRecommendParams>(v).ok())
        .and_then(|p| p.platforms);
    Ok(json!({ "data": hub.streaming.daily_recommend(platforms).await }))
}

async fn handle_scrobble(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let req: StreamingScrobbleRequest = parse(params)?;
    let results = hub.streaming.scrobble(req).await;
    Ok(json!({ "data": { "results": results } }))
}

async fn handle_bili_play_url(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: BiliPlayUrlParams = parse(params)?;
    let data = hub
        .streaming
        .bilibili_play_url(&p.bvid, p.cid)
        .await
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({ "data": data }))
}

async fn handle_bili_pages(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: BiliPagesParams = parse(params)?;
    let pages = hub
        .streaming
        .bilibili_pages(&p.bvid)
        .await
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({ "data": { "pages": pages } }))
}

async fn handle_bili_related(hub: &Arc<ServiceHub>, params: Option<Value>) -> SvcRes {
    let p: BiliPagesParams = parse(params)?;
    let items = hub
        .streaming
        .bilibili_related(&p.bvid)
        .await
        .map_err(|e| ("SERVICE_ERROR", e))?;
    Ok(json!({ "data": { "items": items } }))
}
