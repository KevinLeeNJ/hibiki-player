use super::crypto::{cookie_value, kugou_md5_sign, md5_hex, now_millis, now_secs};
use super::kugou::parse_song_value;
use super::{DESKTOP_UA, SEARCH_TIMEOUT};
use crate::streaming::clean::upgrade_https;
use crate::streaming::model::{
    ResolvedPlayUrl, StreamingAccountStatus, StreamingPlatform, StreamingPlaylist,
    StreamingPlaylistDetail, StreamingQrCode, StreamingQrPollResult, StreamingTrack,
};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};

const QR_CREATE_URL: &str = "https://login-user.kugou.com/v2/qrcode";
const QR_POLL_URL: &str = "https://login-user.kugou.com/v2/get_userinfo_qrcode";
const USER_INFO_URL: &str = "https://gateway.kugou.com/v1/get_user_info";
const SONG_INFO_URL: &str = "https://m.kugou.com/app/i/getSongInfo.php";
const V5_URL: &str = "https://gateway.kugou.com/v5/url";
const MY_LIST_URL: &str = "https://gateway.kugou.com/v3/get_my_list";
const LIST_SONGS_URL: &str = "https://gateway.kugou.com/v4/get_list_songs";
const CLOUD_ADD_LIST_URL: &str = "https://cloudlist.service.kugou.com/v5/add_list";
const CLOUD_UPDATE_LIST_URL: &str = "https://cloudlist.service.kugou.com/v2/update_list";
const CLOUD_DEL_LIST_URL: &str = "https://cloudlist.service.kugou.com/v2/del_list";
const CLOUD_ADD_SONG_URL: &str = "https://cloudlist.service.kugou.com/v6/add_song";
const CLOUD_DEL_SONG_URL: &str = "https://cloudlist.service.kugou.com/v4/delete_songs";
const DAILY_URL: &str = "https://everydayrec.service.kugou.com/everyday_song_recommend";
const HISTORY_URL: &str = "https://gateway.kugou.com/playhistory/youth/v1/upload_songs";
const APPID: &str = "1005";
const SIGN_SALT: &str = "OIlwieks28dk2k092lksi2UIkp";

fn signed_params(
    cookie: Option<&str>,
    extra: &[(&str, String)],
    body: &str,
) -> BTreeMap<String, String> {
    let ts = now_secs().to_string();
    let mid = md5_hex(&now_millis().to_string());
    let mut params = BTreeMap::from([
        ("appid".into(), APPID.into()),
        ("clienttime".into(), ts),
        ("clientver".into(), "12000".into()),
        ("dfid".into(), "-".into()),
        ("mid".into(), mid),
        (
            "token".into(),
            cookie
                .and_then(|c| cookie_value(c, "token"))
                .unwrap_or_default(),
        ),
        (
            "userid".into(),
            cookie
                .and_then(|c| cookie_value(c, "userid"))
                .unwrap_or_else(|| "0".into()),
        ),
    ]);
    for (k, v) in extra {
        params.insert((*k).to_string(), v.clone());
    }
    let sig = kugou_md5_sign(&params, body, SIGN_SALT);
    params.insert("signature".into(), sig);
    params
}

pub async fn generate_qr(client: &reqwest::Client) -> Result<StreamingQrCode, String> {
    let params = signed_params(
        None,
        &[
            ("plat", "4".into()),
            ("type", "1".into()),
            (
                "qrcode_txt",
                "https://h5.kugou.com/apps/loginQRCode/html/index.html?qrcode=".into(),
            ),
        ],
        "",
    );
    let data = client
        .get(QR_CREATE_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .query(&params)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json::<Value>()
        .await
        .map_err(|e| e.to_string())?;
    let key = data
        .pointer("/data/qrcode")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Kugou QR key missing".to_string())?;
    Ok(StreamingQrCode {
        platform: StreamingPlatform::Kg,
        url: format!("https://h5.kugou.com/apps/loginQRCode/html/index.html?qrcode={key}"),
        qrcode_key: key.to_string(),
        image_base64: data
            .pointer("/data/qrcode_img")
            .and_then(Value::as_str)
            .filter(|s| s.starts_with("data:image"))
            .map(String::from),
    })
}

pub async fn poll_qr(
    client: &reqwest::Client,
    qrcode_key: &str,
) -> Result<(StreamingQrPollResult, Option<String>), String> {
    let params = signed_params(
        None,
        &[("plat", "4".into()), ("qrcode", qrcode_key.to_string())],
        "",
    );
    let data = client
        .get(QR_POLL_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .query(&params)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json::<Value>()
        .await
        .map_err(|e| e.to_string())?;
    let status = data
        .pointer("/data/status")
        .and_then(Value::as_i64)
        .unwrap_or(-1);
    match status {
        0 => Ok((poll_res("expired"), None)),
        1 => Ok((poll_res("waiting"), None)),
        2 => Ok((poll_res("scanned"), None)),
        4 => {
            let token = data
                .pointer("/data/token")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "Kugou login token missing".to_string())?;
            let userid = data
                .pointer("/data/userid")
                .and_then(|v| {
                    v.as_i64()
                        .map(|n| n.to_string())
                        .or_else(|| v.as_str().map(String::from))
                })
                .unwrap_or_default();
            let nick = data
                .pointer("/data/nickname")
                .and_then(Value::as_str)
                .unwrap_or("");
            let pic = data
                .pointer("/data/pic")
                .and_then(Value::as_str)
                .unwrap_or("");
            let cookie = format!("token={token}; userid={userid}; nickname={nick}; pic={pic}");
            Ok((poll_res("confirmed"), Some(cookie)))
        }
        _ => Err(format!("Kugou QR poll status {status}")),
    }
}

pub async fn fetch_status(
    client: &reqwest::Client,
    cookie: &str,
) -> Result<StreamingAccountStatus, String> {
    if cookie_value(cookie, "token").is_none() {
        return Ok(StreamingAccountStatus::logged_out(StreamingPlatform::Kg));
    }
    let params = signed_params(Some(cookie), &[], "");
    let resp = client
        .get(USER_INFO_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .query(&params)
        .send()
        .await;
    if let Ok(r) = resp {
        if let Ok(data) = r.json::<Value>().await {
            if let Some(d) = data.get("data").filter(|v| v.is_object()) {
                let is_vip = d.get("is_vip").and_then(Value::as_i64).unwrap_or(0) > 0;
                return Ok(StreamingAccountStatus {
                    platform: StreamingPlatform::Kg,
                    logged_in: true,
                    username: d
                        .get("nickname")
                        .and_then(Value::as_str)
                        .map(String::from)
                        .or_else(|| cookie_value(cookie, "nickname")),
                    user_id: cookie_value(cookie, "userid"),
                    avatar_url: upgrade_https(
                        d.get("pic")
                            .and_then(Value::as_str)
                            .map(String::from)
                            .or_else(|| cookie_value(cookie, "pic")),
                    ),
                    is_vip,
                    vip_label: is_vip.then(|| "VIP".into()),
                });
            }
        }
    }
    Ok(StreamingAccountStatus {
        platform: StreamingPlatform::Kg,
        logged_in: true,
        username: cookie_value(cookie, "nickname"),
        user_id: cookie_value(cookie, "userid"),
        avatar_url: upgrade_https(cookie_value(cookie, "pic")),
        is_vip: false,
        vip_label: None,
    })
}

pub async fn resolve_play_url(
    client: &reqwest::Client,
    hash: &str,
    cookie: Option<&str>,
) -> Result<ResolvedPlayUrl, String> {
    if let Some(c) = cookie {
        for quality in ["flac", "320", "128"] {
            let params = signed_params(
                Some(c),
                &[
                    ("behavior", "play".into()),
                    ("hash", hash.to_string()),
                    ("quality", quality.into()),
                ],
                "",
            );
            if let Ok(resp) = client
                .get(V5_URL)
                .timeout(SEARCH_TIMEOUT)
                .header("User-Agent", DESKTOP_UA)
                .query(&params)
                .send()
                .await
            {
                if let Ok(data) = resp.json::<Value>().await {
                    if let Ok(play) = parse_kugou_play(&data, quality) {
                        return Ok(play);
                    }
                }
            }
        }
    }
    let data = client
        .get(SONG_INFO_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .query(&[("cmd", "playInfo"), ("hash", hash)])
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json::<Value>()
        .await
        .map_err(|e| e.to_string())?;
    parse_kugou_play(&data, "128k")
}

pub fn parse_kugou_play(data: &Value, default_quality: &str) -> Result<ResolvedPlayUrl, String> {
    let url = data
        .get("url")
        .and_then(|v| {
            v.as_str()
                .or_else(|| v.as_array().and_then(|a| a.first()).and_then(Value::as_str))
        })
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Kugou track requires login or VIP".to_string())?;
    let privilege = data.get("privilege").and_then(Value::as_i64).unwrap_or(0);
    let is_trial = privilege == 10 || data.get("try_end").and_then(Value::as_u64).unwrap_or(0) > 0;
    let ext = data
        .get("extName")
        .and_then(Value::as_str)
        .unwrap_or("mp3")
        .to_ascii_lowercase();
    Ok(ResolvedPlayUrl {
        url: upgrade_https(Some(url.to_string())).unwrap_or_else(|| url.to_string()),
        backup_urls: Vec::new(),
        headers: HashMap::from([("Referer".into(), "https://www.kugou.com/".into())]),
        quality: default_quality.to_string(),
        mime_type: Some(format!("audio/{ext}")),
        codec: Some(ext),
        is_trial,
        trial_duration_ms: is_trial.then_some(30_000),
        source: "kugou".into(),
    })
}

pub async fn fetch_playlists(
    client: &reqwest::Client,
    cookie: &str,
) -> Result<Vec<StreamingPlaylist>, String> {
    let params = signed_params(Some(cookie), &[("pagesize", "50".into())], "");
    let data = client
        .get(MY_LIST_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .query(&params)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json::<Value>()
        .await
        .map_err(|e| e.to_string())?;
    let lists = data
        .pointer("/data/info")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    Ok(lists
        .into_iter()
        .filter_map(|p| {
            let id = p.get("listid").and_then(|v| {
                v.as_i64()
                    .map(|n| n.to_string())
                    .or_else(|| v.as_str().map(String::from))
            })?;
            let name = p.get("name").and_then(Value::as_str)?.to_string();
            Some(StreamingPlaylist {
                platform: StreamingPlatform::Kg,
                id,
                name: name.clone(),
                cover_url: upgrade_https(
                    p.get("pic")
                        .and_then(Value::as_str)
                        .map(|s| s.replace("{size}", "400")),
                ),
                track_count: p.get("count").and_then(Value::as_u64).unwrap_or(0) as u32,
                is_liked: name.contains("我喜欢"),
                creator: None,
            })
        })
        .collect())
}

pub async fn fetch_playlist_tracks(
    client: &reqwest::Client,
    cookie: &str,
    list_id: &str,
) -> Result<StreamingPlaylistDetail, String> {
    let params = signed_params(
        Some(cookie),
        &[
            ("listid", list_id.to_string()),
            ("page", "1".into()),
            ("pagesize", "100".into()),
        ],
        "",
    );
    let data = client
        .get(LIST_SONGS_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .query(&params)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json::<Value>()
        .await
        .map_err(|e| e.to_string())?;
    let tracks: Vec<StreamingTrack> = data
        .pointer("/data/info")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(parse_song_value).collect())
        .unwrap_or_default();
    let playlist = StreamingPlaylist {
        platform: StreamingPlatform::Kg,
        id: list_id.to_string(),
        name: "Playlist".into(),
        cover_url: tracks.first().and_then(|t| t.cover_url.clone()),
        track_count: tracks.len() as u32,
        is_liked: false,
        creator: None,
    };
    Ok(StreamingPlaylistDetail { playlist, tracks })
}

async fn cloudlist_post(
    client: &reqwest::Client,
    url: &str,
    cookie: &str,
    body: Value,
) -> Result<Value, String> {
    let body_str = body.to_string();
    let params = signed_params(Some(cookie), &[], &body_str);
    let data = client
        .post(url)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .header("Content-Type", "application/json")
        .query(&params)
        .body(body_str)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json::<Value>()
        .await
        .map_err(|e| e.to_string())?;
    let status = data.get("status").and_then(Value::as_i64).unwrap_or(0);
    let err_code = data.get("error_code").and_then(Value::as_i64).unwrap_or(0);
    if status != 1 || err_code != 0 {
        let msg = data
            .get("error")
            .or_else(|| data.get("errmsg"))
            .and_then(Value::as_str)
            .unwrap_or("request failed");
        return Err(format!("Kugou error ({status}/{err_code}): {msg}"));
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
    let userid = cookie_value(cookie, "userid")
        .and_then(|s| s.parse::<i64>().ok())
        .ok_or_else(|| "Missing Kugou userid cookie".to_string())?;
    let data = cloudlist_post(
        client,
        CLOUD_ADD_LIST_URL,
        cookie,
        json!({
            "name": trimmed,
            "type": 0,
            "list_create_userid": userid,
            "list_create_listid": 0,
            "is_pri": 0,
            "source": 1
        }),
    )
    .await?;
    let id = data
        .pointer("/data/info/listid")
        .or_else(|| data.pointer("/data/listid"))
        .and_then(|v| {
            v.as_i64()
                .map(|n| n.to_string())
                .or_else(|| v.as_str().map(String::from))
        })
        .ok_or_else(|| "Kugou created playlist missing listid".to_string())?;
    Ok(StreamingPlaylist {
        platform: StreamingPlatform::Kg,
        id,
        name: trimmed.to_string(),
        cover_url: None,
        track_count: 0,
        is_liked: false,
        creator: None,
    })
}

pub async fn rename_playlist(
    client: &reqwest::Client,
    cookie: &str,
    list_id: &str,
    name: &str,
) -> Result<(), String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Playlist name is required".into());
    }
    let id = list_id
        .parse::<i64>()
        .map_err(|_| format!("Invalid Kugou listid: {list_id}"))?;
    cloudlist_post(
        client,
        CLOUD_UPDATE_LIST_URL,
        cookie,
        json!({ "listid": id, "name": trimmed }),
    )
    .await?;
    Ok(())
}

pub async fn delete_playlist(
    client: &reqwest::Client,
    cookie: &str,
    list_id: &str,
) -> Result<(), String> {
    let id = list_id
        .parse::<i64>()
        .map_err(|_| format!("Invalid Kugou listid: {list_id}"))?;
    let userid = cookie_value(cookie, "userid")
        .and_then(|s| s.parse::<i64>().ok())
        .ok_or_else(|| "Missing Kugou userid cookie".to_string())?;
    cloudlist_post(
        client,
        CLOUD_DEL_LIST_URL,
        cookie,
        json!({ "listid": id, "userid": userid }),
    )
    .await?;
    Ok(())
}

pub async fn add_tracks(
    client: &reqwest::Client,
    cookie: &str,
    list_id: &str,
    track_ids: &[String],
) -> Result<(), String> {
    if track_ids.is_empty() {
        return Ok(());
    }
    let id = list_id
        .parse::<i64>()
        .map_err(|_| format!("Invalid Kugou listid: {list_id}"))?;
    let mut entries = Vec::with_capacity(track_ids.len());
    for hash in track_ids {
        let info = client
            .get(SONG_INFO_URL)
            .timeout(SEARCH_TIMEOUT)
            .header("User-Agent", DESKTOP_UA)
            .query(&[("cmd", "playInfo"), ("hash", hash.as_str())])
            .send()
            .await
            .map_err(|e| e.to_string())?
            .json::<Value>()
            .await
            .map_err(|e| e.to_string())?;
        let name = info
            .get("songName")
            .or_else(|| info.get("fileName"))
            .and_then(Value::as_str)
            .unwrap_or(hash);
        let album_id = info.get("albumid").and_then(Value::as_i64).unwrap_or(0);
        let mix_id = info
            .get("mixsongid")
            .or_else(|| info.get("album_audio_id"))
            .and_then(Value::as_i64)
            .unwrap_or(0);
        entries.push(json!({
            "name": name,
            "hash": hash,
            "album_id": album_id,
            "mixsongid": mix_id
        }));
    }
    cloudlist_post(
        client,
        CLOUD_ADD_SONG_URL,
        cookie,
        json!({ "listid": id, "data": entries }),
    )
    .await?;
    Ok(())
}

pub async fn remove_tracks(
    client: &reqwest::Client,
    cookie: &str,
    list_id: &str,
    track_ids: &[String],
) -> Result<(), String> {
    if track_ids.is_empty() {
        return Ok(());
    }
    let id = list_id
        .parse::<i64>()
        .map_err(|_| format!("Invalid Kugou listid: {list_id}"))?;
    let params = signed_params(
        Some(cookie),
        &[
            ("listid", list_id.to_string()),
            ("page", "1".into()),
            ("pagesize", "100".into()),
        ],
        "",
    );
    let data = client
        .get(LIST_SONGS_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .query(&params)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json::<Value>()
        .await
        .map_err(|e| e.to_string())?;
    let wanted: std::collections::HashSet<&str> = track_ids.iter().map(|s| s.as_str()).collect();
    let file_ids: Vec<i64> = data
        .pointer("/data/info")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    let hash = item
                        .get("hash")
                        .or_else(|| item.get("FileHash"))?
                        .as_str()?;
                    if !wanted.contains(hash) {
                        return None;
                    }
                    item.get("fileid").and_then(Value::as_i64)
                })
                .collect()
        })
        .unwrap_or_default();
    if file_ids.is_empty() {
        return Err("No matching tracks found in Kugou playlist".into());
    }
    cloudlist_post(
        client,
        CLOUD_DEL_SONG_URL,
        cookie,
        json!({ "listid": id, "data": file_ids }),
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
    let liked = fetch_playlists(client, cookie)
        .await?
        .into_iter()
        .find(|pl| pl.is_liked)
        .ok_or_else(|| "Kugou liked playlist not found".to_string())?;
    let ids = [track_id.to_string()];
    if like {
        add_tracks(client, cookie, &liked.id, &ids).await
    } else {
        remove_tracks(client, cookie, &liked.id, &ids).await
    }
}

pub async fn fetch_daily_recommend(
    client: &reqwest::Client,
    cookie: &str,
) -> Result<Vec<StreamingTrack>, String> {
    let params = signed_params(Some(cookie), &[], "");
    let data = client
        .get(DAILY_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .query(&params)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json::<Value>()
        .await
        .map_err(|e| e.to_string())?;
    Ok(data
        .pointer("/data/song_list")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(parse_song_value).collect())
        .unwrap_or_default())
}

async fn resolve_mix_song_id(client: &reqwest::Client, hash: &str) -> Option<i64> {
    let info = client
        .get(SONG_INFO_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .query(&[("cmd", "playInfo"), ("hash", hash)])
        .send()
        .await
        .ok()?
        .json::<Value>()
        .await
        .ok()?;
    info.get("mixsongid")
        .or_else(|| info.get("album_audio_id"))
        .and_then(|v| {
            v.as_i64()
                .or_else(|| v.as_str().and_then(|s| s.parse::<i64>().ok()))
        })
        .filter(|&id| id > 0)
}

pub async fn report_play(
    client: &reqwest::Client,
    cookie: &str,
    hash: &str,
    mix_song_id: Option<&str>,
    _played_secs: u64,
) -> Result<(), String> {
    let userid = cookie_value(cookie, "userid")
        .and_then(|s| s.parse::<i64>().ok())
        .filter(|&id| id > 0)
        .ok_or_else(|| "Missing Kugou userid".to_string())?;
    let token = cookie_value(cookie, "token")
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Missing Kugou token".to_string())?;
    let mxid = match mix_song_id
        .and_then(|s| s.trim().parse::<i64>().ok())
        .filter(|&id| id > 0)
    {
        Some(id) => id,
        None => resolve_mix_song_id(client, hash)
            .await
            .ok_or_else(|| format!("Unable to resolve Kugou mixsongid for {hash}"))?,
    };
    let body = json!({
        "songs": [{ "mxid": mxid, "ot": now_secs(), "pc": 1, "op": 1 }],
        "userid": userid,
        "token": token,
        "type": 1
    })
    .to_string();
    let params = signed_params(Some(cookie), &[], &body);
    let resp = client
        .post(HISTORY_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .header("Content-Type", "application/json")
        .query(&params)
        .body(body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Kugou report HTTP {}", resp.status().as_u16()));
    }
    let data = resp.json::<Value>().await.map_err(|e| e.to_string())?;
    let status = data.get("status").and_then(Value::as_i64).unwrap_or(0);
    let errcode = data.get("errcode").and_then(Value::as_i64).unwrap_or(0);
    if status != 1 && errcode != 0 {
        let msg = data
            .get("errmsg")
            .or_else(|| data.get("error"))
            .and_then(Value::as_str)
            .unwrap_or("");
        return Err(if msg.is_empty() {
            format!("Kugou scrobble error {errcode}")
        } else {
            format!("Kugou scrobble error {errcode}: {msg}")
        });
    }
    Ok(())
}

fn poll_res(status: &str) -> StreamingQrPollResult {
    StreamingQrPollResult {
        status: status.into(),
        message: String::new(),
        auth: None,
    }
}
