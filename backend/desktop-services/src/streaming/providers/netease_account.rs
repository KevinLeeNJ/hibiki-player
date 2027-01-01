use super::crypto::{cookie_value, netease_weapi, parse_set_cookies};
use super::netease::parse_song_value;
use super::{DESKTOP_UA, SEARCH_TIMEOUT};
use crate::streaming::clean::upgrade_https;
use crate::streaming::model::{
    ResolvedPlayUrl, StreamingAccountStatus, StreamingPlatform, StreamingPlaylist,
    StreamingPlaylistDetail, StreamingQrCode, StreamingQrPollResult, StreamingTrack,
};
use serde_json::{json, Value};
use std::collections::HashMap;

const BASE_COOKIE: &str = "os=pc; appver=2.10.6; channel=netease;";
const REFERER: &str = "https://music.163.com/";
const UNIKEY_URL: &str = "https://music.163.com/weapi/login/qrcode/unikey";
const QR_LOGIN_URL: &str = "https://music.163.com/weapi/login/qrcode/client/login";
const ACCOUNT_URL: &str = "https://music.163.com/weapi/nuser/account/get";
const PLAYER_URL: &str = "https://interface3.music.163.com/api/song/enhance/player/url/v1";
const PLAYLIST_URL: &str = "https://music.163.com/api/user/playlist";
const PLAYLIST_DETAIL_URL: &str = "https://music.163.com/api/v6/playlist/detail";
const PLAYLIST_CREATE_URL: &str = "https://music.163.com/weapi/playlist/create";
const PLAYLIST_RENAME_URL: &str = "https://music.163.com/weapi/playlist/update/name";
const PLAYLIST_DELETE_URL: &str = "https://music.163.com/weapi/playlist/delete";
const PLAYLIST_TRACKS_URL: &str = "https://music.163.com/weapi/playlist/manipulate/tracks";
const SONG_LIKE_URL: &str = "https://music.163.com/weapi/song/like";
const SONG_DETAIL_URL: &str = "https://music.163.com/api/song/detail";
const DAILY_URL: &str = "https://music.163.com/weapi/v3/discovery/recommend/songs";
const WEBLOG_URL: &str = "https://music.163.com/weapi/feedback/weblog";
const AUTH_KEYS: [&str; 3] = ["MUSIC_U", "__csrf", "NMTID"];

async fn weapi_post(
    client: &reqwest::Client,
    url: &str,
    cookie: Option<&str>,
    mut body: Value,
) -> Result<(reqwest::header::HeaderMap, Value), String> {
    let csrf = cookie
        .and_then(|c| cookie_value(c, "__csrf"))
        .unwrap_or_default();
    if !csrf.is_empty() {
        if let Some(obj) = body.as_object_mut() {
            obj.entry("csrf_token").or_insert_with(|| json!(csrf));
        }
    }
    let form = netease_weapi(&body.to_string())?;
    let merged = cookie
        .filter(|c| !c.is_empty())
        .map_or_else(|| BASE_COOKIE.to_string(), |c| format!("{BASE_COOKIE} {c}"));
    let mut req = client
        .post(url)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .header("Referer", REFERER)
        .header("Cookie", merged)
        .form(&form);
    if !csrf.is_empty() {
        req = req.query(&[("csrf_token", csrf.as_str())]);
    }
    let resp = req.send().await.map_err(|e| e.to_string())?;
    let headers = resp.headers().clone();
    let json = resp.json::<Value>().await.map_err(|e| e.to_string())?;
    Ok((headers, json))
}

pub async fn generate_qr(client: &reqwest::Client) -> Result<StreamingQrCode, String> {
    let (_, data) = weapi_post(client, UNIKEY_URL, None, json!({ "type": 1 })).await?;
    let key = data
        .get("unikey")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "NetEase QR unikey missing".to_string())?;
    Ok(StreamingQrCode {
        platform: StreamingPlatform::Wy,
        url: format!("https://music.163.com/login?codekey={key}"),
        qrcode_key: key.to_string(),
        image_base64: None,
    })
}

pub async fn poll_qr(
    client: &reqwest::Client,
    qrcode_key: &str,
) -> Result<(StreamingQrPollResult, Option<String>), String> {
    let (headers, data) = weapi_post(
        client,
        QR_LOGIN_URL,
        None,
        json!({ "key": qrcode_key, "type": 1 }),
    )
    .await?;
    let code = data.get("code").and_then(Value::as_i64).unwrap_or(-1);
    let message = data
        .get("message")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let status = match code {
        800 => "expired",
        801 => "waiting",
        802 => "scanned",
        803 => {
            let cookie = parse_set_cookies(&headers, Some(&AUTH_KEYS));
            if cookie_value(&cookie, "MUSIC_U").is_none() {
                return Err("NetEase login succeeded without MUSIC_U cookie".into());
            }
            return Ok((
                StreamingQrPollResult {
                    status: "confirmed".into(),
                    message,
                    auth: None,
                },
                Some(cookie),
            ));
        }
        _ => return Err(format!("NetEase QR poll error {code}: {message}")),
    };
    Ok((
        StreamingQrPollResult {
            status: status.into(),
            message,
            auth: None,
        },
        None,
    ))
}

pub async fn fetch_status(
    client: &reqwest::Client,
    cookie: &str,
) -> Result<StreamingAccountStatus, String> {
    let (_, data) = weapi_post(client, ACCOUNT_URL, Some(cookie), json!({})).await?;
    Ok(parse_account_status(&data))
}

pub fn parse_account_status(data: &Value) -> StreamingAccountStatus {
    let Some(profile) = data.get("profile").filter(|v| v.is_object()) else {
        return StreamingAccountStatus::logged_out(StreamingPlatform::Wy);
    };
    let vip_type = data
        .pointer("/account/vipType")
        .or_else(|| profile.get("vipType"))
        .and_then(Value::as_i64)
        .unwrap_or(0);
    StreamingAccountStatus {
        platform: StreamingPlatform::Wy,
        logged_in: true,
        username: profile
            .get("nickname")
            .and_then(Value::as_str)
            .map(String::from),
        user_id: profile
            .get("userId")
            .and_then(Value::as_i64)
            .map(|id| id.to_string()),
        avatar_url: upgrade_https(
            profile
                .get("avatarUrl")
                .and_then(Value::as_str)
                .map(String::from),
        ),
        is_vip: vip_type > 0,
        vip_label: (vip_type > 0).then(|| "VIP".into()),
    }
}

pub async fn resolve_play_url(
    client: &reqwest::Client,
    song_id: &str,
    cookie: Option<&str>,
) -> Result<ResolvedPlayUrl, String> {
    let id_num: i64 = song_id
        .trim()
        .parse()
        .map_err(|_| format!("Invalid NetEase song id: {song_id}"))?;
    let merged = cookie
        .filter(|c| !c.is_empty())
        .map_or_else(|| BASE_COOKIE.to_string(), |c| format!("{BASE_COOKIE} {c}"));
    let levels: &[&str] = if cookie.is_some() {
        &["jymaster", "hires", "lossless", "exhigh", "standard"]
    } else {
        &["exhigh", "standard"]
    };
    let mut last_err = "NetEase returned no playable URL (login or VIP required)".to_string();
    for level in levels {
        let resp = client
            .post(PLAYER_URL)
            .timeout(SEARCH_TIMEOUT)
            .header("User-Agent", DESKTOP_UA)
            .header("Referer", REFERER)
            .header("Cookie", &merged)
            .form(&[
                ("ids", format!("[{id_num}]")),
                ("level", (*level).into()),
                ("encodeType", "flac".into()),
            ])
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let data = resp.json::<Value>().await.map_err(|e| e.to_string())?;
        match parse_play_url(&data) {
            Ok(play) => return Ok(play),
            Err(e) => last_err = e,
        }
    }
    Err(last_err)
}

pub fn parse_play_url(data: &Value) -> Result<ResolvedPlayUrl, String> {
    let item = data
        .pointer("/data/0")
        .ok_or_else(|| "NetEase play URL empty".to_string())?;
    let url = item
        .get("url")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "NetEase track requires login or VIP".to_string())?;
    let trial_ms = item
        .get("freeTrialInfo")
        .filter(|v| v.is_object())
        .and_then(|t| {
            let s = t.get("start").and_then(Value::as_u64)?;
            let e = t.get("end").and_then(Value::as_u64)?;
            (e > s).then_some((e - s) * 1000)
        });
    let quality = item
        .get("level")
        .and_then(Value::as_str)
        .unwrap_or("standard")
        .to_string();
    let codec = item
        .get("type")
        .and_then(Value::as_str)
        .map(str::to_ascii_lowercase);
    Ok(ResolvedPlayUrl {
        url: upgrade_https(Some(url.to_string())).unwrap_or_else(|| url.to_string()),
        backup_urls: Vec::new(),
        headers: HashMap::from([("Referer".into(), REFERER.into())]),
        quality,
        mime_type: codec.as_deref().map(|c| format!("audio/{c}")),
        codec,
        is_trial: trial_ms.is_some(),
        trial_duration_ms: trial_ms,
        source: "netease".into(),
    })
}

pub async fn fetch_playlists(
    client: &reqwest::Client,
    cookie: &str,
) -> Result<Vec<StreamingPlaylist>, String> {
    let status = fetch_status(client, cookie).await?;
    let uid = status
        .user_id
        .ok_or_else(|| "NetEase login expired".to_string())?;
    let data = client
        .get(PLAYLIST_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .header("Referer", REFERER)
        .header("Cookie", format!("{BASE_COOKIE} {cookie}"))
        .query(&[("uid", uid.as_str()), ("limit", "50"), ("offset", "0")])
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json::<Value>()
        .await
        .map_err(|e| e.to_string())?;
    Ok(data
        .get("playlist")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|p| {
            let id = p.get("id").and_then(Value::as_i64)?.to_string();
            let name = p.get("name").and_then(Value::as_str)?.to_string();
            Some(StreamingPlaylist {
                platform: StreamingPlatform::Wy,
                id,
                name,
                cover_url: upgrade_https(
                    p.get("coverImgUrl")
                        .and_then(Value::as_str)
                        .map(String::from),
                ),
                track_count: p.get("trackCount").and_then(Value::as_u64).unwrap_or(0) as u32,
                is_liked: p.get("specialType").and_then(Value::as_i64) == Some(5),
                creator: p
                    .pointer("/creator/nickname")
                    .and_then(Value::as_str)
                    .map(String::from),
            })
        })
        .collect())
}

pub async fn fetch_playlist_tracks(
    client: &reqwest::Client,
    cookie: &str,
    playlist_id: &str,
) -> Result<StreamingPlaylistDetail, String> {
    let merged = format!("{BASE_COOKIE} {cookie}");
    let data = client
        .get(PLAYLIST_DETAIL_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .header("Referer", REFERER)
        .header("Cookie", &merged)
        .query(&[("id", playlist_id), ("n", "200")])
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json::<Value>()
        .await
        .map_err(|e| e.to_string())?;
    let pl = data.get("playlist").cloned().unwrap_or(Value::Null);
    let playlist = StreamingPlaylist {
        platform: StreamingPlatform::Wy,
        id: playlist_id.to_string(),
        name: pl
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("Playlist")
            .to_string(),
        cover_url: upgrade_https(
            pl.get("coverImgUrl")
                .and_then(Value::as_str)
                .map(String::from),
        ),
        track_count: pl.get("trackCount").and_then(Value::as_u64).unwrap_or(0) as u32,
        is_liked: pl.get("specialType").and_then(Value::as_i64) == Some(5),
        creator: pl
            .pointer("/creator/nickname")
            .and_then(Value::as_str)
            .map(String::from),
    };
    let track_ids: Vec<i64> = pl
        .get("trackIds")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.get("id").and_then(Value::as_i64))
                .take(100)
                .collect()
        })
        .unwrap_or_default();
    let tracks = if !track_ids.is_empty() {
        let ids_str = track_ids
            .iter()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join(",");
        let detail = client
            .get(SONG_DETAIL_URL)
            .timeout(SEARCH_TIMEOUT)
            .header("User-Agent", DESKTOP_UA)
            .header("Referer", REFERER)
            .header("Cookie", &merged)
            .query(&[("ids", format!("[{ids_str}]"))])
            .send()
            .await
            .map_err(|e| e.to_string())?
            .json::<Value>()
            .await
            .map_err(|e| e.to_string())?;
        detail
            .get("songs")
            .and_then(Value::as_array)
            .map(|arr| arr.iter().filter_map(parse_song_value).collect())
            .unwrap_or_default()
    } else {
        pl.get("tracks")
            .and_then(Value::as_array)
            .map(|arr| arr.iter().filter_map(parse_song_value).collect())
            .unwrap_or_default()
    };
    Ok(StreamingPlaylistDetail { playlist, tracks })
}

async fn weapi_authed_json(
    client: &reqwest::Client,
    url: &str,
    cookie: &str,
    mut body: Value,
) -> Result<Value, String> {
    let csrf = cookie_value(cookie, "__csrf").unwrap_or_default();
    if let Some(obj) = body.as_object_mut() {
        obj.insert("csrf_token".into(), json!(csrf));
    }
    let full_url = if csrf.is_empty() {
        url.to_string()
    } else {
        format!("{url}?csrf_token={csrf}")
    };
    let (_, data) = weapi_post(client, &full_url, Some(cookie), body).await?;
    let code = data.get("code").and_then(Value::as_i64).unwrap_or(-1);
    let body_code = data
        .pointer("/body/code")
        .and_then(Value::as_i64)
        .unwrap_or(200);
    if code != 200 || body_code != 200 {
        let msg = data
            .pointer("/body/message")
            .or_else(|| data.get("message"))
            .or_else(|| data.get("msg"))
            .and_then(Value::as_str)
            .unwrap_or("request failed");
        return Err(format!("NetEase error ({code}/{body_code}): {msg}"));
    }
    Ok(data)
}

pub async fn create_playlist(
    client: &reqwest::Client,
    cookie: &str,
    name: &str,
) -> Result<StreamingPlaylist, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Playlist name is required".into());
    }
    let data = weapi_authed_json(
        client,
        PLAYLIST_CREATE_URL,
        cookie,
        json!({ "name": trimmed, "privacy": 0, "type": "NORMAL" }),
    )
    .await?;
    let id = data
        .pointer("/playlist/id")
        .or_else(|| data.get("id"))
        .and_then(Value::as_i64)
        .ok_or_else(|| "NetEase playlist id missing".to_string())?
        .to_string();
    Ok(StreamingPlaylist {
        platform: StreamingPlatform::Wy,
        id,
        name: trimmed.to_string(),
        cover_url: upgrade_https(
            data.pointer("/playlist/coverImgUrl")
                .and_then(Value::as_str)
                .map(String::from),
        ),
        track_count: 0,
        is_liked: false,
        creator: data
            .pointer("/playlist/creator/nickname")
            .and_then(Value::as_str)
            .map(String::from),
    })
}

pub async fn rename_playlist(
    client: &reqwest::Client,
    cookie: &str,
    playlist_id: &str,
    name: &str,
) -> Result<(), String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Playlist name is required".into());
    }
    weapi_authed_json(
        client,
        PLAYLIST_RENAME_URL,
        cookie,
        json!({ "id": playlist_id, "name": trimmed }),
    )
    .await?;
    Ok(())
}

pub async fn delete_playlist(
    client: &reqwest::Client,
    cookie: &str,
    playlist_id: &str,
) -> Result<(), String> {
    weapi_authed_json(
        client,
        PLAYLIST_DELETE_URL,
        cookie,
        json!({ "pid": playlist_id, "ids": format!("[{playlist_id}]") }),
    )
    .await?;
    Ok(())
}

pub async fn manipulate_tracks(
    client: &reqwest::Client,
    cookie: &str,
    playlist_id: &str,
    track_ids: &[String],
    op: &str,
) -> Result<(), String> {
    if track_ids.is_empty() {
        return Ok(());
    }
    let encoded_ids = serde_json::to_string(track_ids).map_err(|e| e.to_string())?;
    weapi_authed_json(
        client,
        PLAYLIST_TRACKS_URL,
        cookie,
        json!({ "op": op, "pid": playlist_id, "trackIds": encoded_ids, "imme": "true" }),
    )
    .await?;
    Ok(())
}

pub async fn like_track(
    client: &reqwest::Client,
    cookie: &str,
    track_id: &str,
    like: bool,
) -> Result<(), String> {
    weapi_authed_json(
        client,
        SONG_LIKE_URL,
        cookie,
        json!({ "alg": "itembased", "trackId": track_id, "like": like, "time": 0 }),
    )
    .await?;
    Ok(())
}

pub async fn fetch_daily_recommend(
    client: &reqwest::Client,
    cookie: &str,
) -> Result<Vec<StreamingTrack>, String> {
    let (_, data) = weapi_post(client, DAILY_URL, Some(cookie), json!({})).await?;
    Ok(data
        .pointer("/data/dailySongs")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(parse_song_value).collect())
        .unwrap_or_default())
}

pub async fn report_play(
    client: &reqwest::Client,
    cookie: &str,
    song_id: &str,
    played_secs: u64,
) -> Result<(), String> {
    let id_num: i64 = song_id
        .trim()
        .parse()
        .map_err(|_| format!("Invalid NetEase song id: {song_id}"))?;
    let logs = json!([{
        "action": "play",
        "json": {
            "download": 0,
            "end": "playend",
            "id": id_num,
            "source": "list",
            "sourceId": "",
            "time": played_secs.max(1),
            "type": "song",
            "wifi": 0
        }
    }]);
    let (_, data) = weapi_post(
        client,
        WEBLOG_URL,
        Some(cookie),
        json!({ "logs": logs.to_string() }),
    )
    .await?;
    let code = data.get("code").and_then(Value::as_i64).unwrap_or(-1);
    if code != 200 {
        let msg = data
            .get("message")
            .or_else(|| data.get("msg"))
            .and_then(Value::as_str)
            .unwrap_or("");
        return Err(if msg.is_empty() {
            format!("NetEase scrobble error {code}")
        } else {
            format!("NetEase scrobble error {code}: {msg}")
        });
    }
    Ok(())
}
