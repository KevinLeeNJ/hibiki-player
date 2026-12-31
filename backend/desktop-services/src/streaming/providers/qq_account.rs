use super::crypto::{cookie_value, parse_set_cookies};
use super::qq::parse_song_value;
use super::{DESKTOP_UA, SEARCH_TIMEOUT};
use crate::streaming::clean::upgrade_https;
use crate::streaming::model::{
    ResolvedPlayUrl, StreamingAccountStatus, StreamingPlatform, StreamingPlaylist,
    StreamingPlaylistDetail, StreamingQrCode, StreamingQrPollResult, StreamingTrack,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use serde_json::{json, Value};
use std::collections::HashMap;

const MUSICU_URL: &str = "https://u.y.qq.com/cgi-bin/musicu.fcg";
const REFERER: &str = "https://y.qq.com/";
const QQ_QR_SHOW: &str = "https://ssl.ptlogin2.qq.com/ptqrshow?appid=716027609&e=2&l=M&s=3&d=72&v=4&t=0.5&daid=383&pt_3rd_aid=100497308";
const QQ_QR_POLL: &str = "https://ssl.ptlogin2.qq.com/ptqrlogin";
const WX_QR_CONNECT: &str = "https://open.weixin.qq.com/connect/qrconnect?appid=wx48db31d50e334801&redirect_uri=https%3A%2F%2Fy.qq.com%2Fportal%2Fwx_redirect.html%3Flogin_type%3D2&response_type=code&scope=snsapi_login&state=STATE";
const WX_QR_POLL: &str = "https://lp.open.weixin.qq.com/connect/l/qrconnect";
const HOMEPAGE_URL: &str = "https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg";
const CDINFO_URL: &str = "https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg";
const REPORT_URL: &str = "https://stat6.y.qq.com/pc/fcgi-bin/cgi_music_webreport.fcg";
const QQ_COOKIE_KEYS: [&str; 6] = [
    "uin",
    "qqmusic_key",
    "qm_keyst",
    "p_skey",
    "musicid",
    "tmeLoginType",
];

fn hash33(sig: &str) -> u32 {
    sig.bytes()
        .fold(0u32, |h, b| h.wrapping_add(h << 5).wrapping_add(b as u32))
        & 0x7fff_ffff
}

fn qq_uin(cookie: &str) -> Option<String> {
    cookie_value(cookie, "uin")
        .or_else(|| cookie_value(cookie, "musicid"))
        .map(|s| s.trim_start_matches(['o', '0']).to_string())
        .filter(|s| !s.is_empty())
}

fn qq_key(cookie: &str) -> Option<String> {
    cookie_value(cookie, "qqmusic_key").or_else(|| cookie_value(cookie, "qm_keyst"))
}

async fn musicu_authed(
    client: &reqwest::Client,
    module: &str,
    method: &str,
    param: Value,
    cookie: Option<&str>,
) -> Result<Value, String> {
    let uin = cookie.and_then(qq_uin).unwrap_or_else(|| "0".into());
    let authst = cookie.and_then(qq_key).unwrap_or_default();
    let body = json!({
        "comm": { "ct": 24, "cv": 0, "uin": uin, "authst": authst },
        "req": { "module": module, "method": method, "param": param }
    });
    let mut req = client
        .post(MUSICU_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .header("Referer", REFERER);
    if let Some(c) = cookie.filter(|s| !s.is_empty()) {
        req = req.header("Cookie", c);
    }
    let data = req
        .json(&body)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json::<Value>()
        .await
        .map_err(|e| e.to_string())?;
    data.pointer("/req/data")
        .cloned()
        .ok_or_else(|| "QQ Music empty response".into())
}

pub async fn generate_qr(
    client: &reqwest::Client,
    channel: Option<&str>,
) -> Result<StreamingQrCode, String> {
    if channel == Some("wechat") {
        let html = client
            .get(WX_QR_CONNECT)
            .timeout(SEARCH_TIMEOUT)
            .header("User-Agent", DESKTOP_UA)
            .send()
            .await
            .map_err(|e| e.to_string())?
            .text()
            .await
            .map_err(|e| e.to_string())?;
        let uuid = html
            .split("uuid=")
            .nth(1)
            .and_then(|s| s.split(['&', '"', '\'']).next())
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "WeChat QR uuid missing".to_string())?;
        return Ok(StreamingQrCode {
            platform: StreamingPlatform::Tx,
            url: format!("https://open.weixin.qq.com/connect/confirm?uuid={uuid}"),
            qrcode_key: format!("wx:{uuid}"),
            image_base64: None,
        });
    }
    let resp = client
        .get(QQ_QR_SHOW)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let set_cookie = parse_set_cookies(resp.headers(), Some(&["qrsig"]));
    let qrsig = cookie_value(&set_cookie, "qrsig")
        .ok_or_else(|| "QQ QR qrsig cookie missing".to_string())?;
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    Ok(StreamingQrCode {
        platform: StreamingPlatform::Tx,
        url: String::new(),
        qrcode_key: format!("qq:{qrsig}"),
        image_base64: Some(format!("data:image/png;base64,{}", BASE64.encode(bytes))),
    })
}

pub async fn poll_qr(
    client: &reqwest::Client,
    qrcode_key: &str,
) -> Result<(StreamingQrPollResult, Option<String>), String> {
    if let Some(uuid) = qrcode_key.strip_prefix("wx:") {
        return poll_wx_qr(client, uuid).await;
    }
    let qrsig = qrcode_key.strip_prefix("qq:").unwrap_or(qrcode_key);
    let token = hash33(qrsig).to_string();
    let text = client
        .get(QQ_QR_POLL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .header("Cookie", format!("qrsig={qrsig}"))
        .query(&[
            ("u1", "https://y.qq.com/portal/profile.html"),
            ("ptqrtoken", token.as_str()),
            ("ptredirect", "0"),
            ("h", "1"),
            ("t", "1"),
            ("g", "1"),
            ("from_ui", "1"),
            ("ptlang", "2052"),
            ("action", "0-0-1"),
            ("js_ver", "24010815"),
            ("js_type", "1"),
            ("aid", "716027609"),
            ("daid", "383"),
            ("pt_3rd_aid", "100497308"),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?
        .text()
        .await
        .map_err(|e| e.to_string())?;
    let parts = parse_ptui_cb(&text);
    let code = parts.first().map(String::as_str).unwrap_or("");
    let message = parts.get(4).cloned().unwrap_or_default();
    match code {
        "66" => Ok((poll_res("waiting", message), None)),
        "67" => Ok((poll_res("scanned", message), None)),
        "65" => Ok((poll_res("expired", message), None)),
        "0" => {
            let redirect = parts.get(2).map(String::as_str).unwrap_or("");
            let no_redirect = reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(SEARCH_TIMEOUT)
                .build()
                .unwrap_or_else(|_| client.clone());
            let resp = no_redirect
                .get(redirect)
                .header("User-Agent", DESKTOP_UA)
                .send()
                .await
                .map_err(|e| e.to_string())?;
            let cookie = parse_set_cookies(resp.headers(), Some(&QQ_COOKIE_KEYS));
            if cookie.is_empty() {
                return Err("QQ login confirmed without session cookies".into());
            }
            Ok((poll_res("confirmed", message), Some(cookie)))
        }
        _ => Err(format!("QQ QR poll error {code}: {message}")),
    }
}

async fn poll_wx_qr(
    client: &reqwest::Client,
    uuid: &str,
) -> Result<(StreamingQrPollResult, Option<String>), String> {
    let text = client
        .get(WX_QR_POLL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .query(&[("uuid", uuid), ("last", "404")])
        .send()
        .await
        .map_err(|e| e.to_string())?
        .text()
        .await
        .map_err(|e| e.to_string())?;
    let code = extract_js_var(&text, "wx_errcode").unwrap_or_default();
    match code.as_str() {
        "408" => Ok((poll_res("waiting", String::new()), None)),
        "404" => Ok((poll_res("scanned", String::new()), None)),
        "402" | "403" => Ok((poll_res("expired", String::new()), None)),
        "405" => {
            let wx_code = extract_js_var(&text, "wx_code")
                .ok_or_else(|| "WeChat login code missing".to_string())?;
            let data = musicu_authed(
                client,
                "music.login.LoginServer",
                "Login",
                json!({ "code": wx_code, "loginMode": 1, "strAppid": "wx48db31d50e334801" }),
                None,
            )
            .await?;
            let musickey = data
                .get("musickey")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "QQ Music key missing after WeChat login".to_string())?;
            let uin = data
                .get("musicid")
                .and_then(Value::as_i64)
                .map(|n| n.to_string())
                .unwrap_or_default();
            let cookie =
                format!("uin={uin}; qqmusic_key={musickey}; qm_keyst={musickey}; tmeLoginType=1;");
            Ok((poll_res("confirmed", String::new()), Some(cookie)))
        }
        _ => Err(format!("WeChat QR poll error {code}")),
    }
}

pub async fn fetch_status(
    client: &reqwest::Client,
    cookie: &str,
) -> Result<StreamingAccountStatus, String> {
    let Some(uin) = qq_uin(cookie) else {
        return Ok(StreamingAccountStatus::logged_out(StreamingPlatform::Tx));
    };
    let data = client
        .get(HOMEPAGE_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .header("Referer", REFERER)
        .header("Cookie", cookie)
        .query(&[
            ("cid", "205360838"),
            ("ct", "20"),
            ("userid", uin.as_str()),
            ("reqfrom", "1"),
            ("reqtype", "0"),
            ("format", "json"),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json::<Value>()
        .await
        .map_err(|e| e.to_string())?;
    let creator = data.pointer("/data/creator").filter(|v| v.is_object());
    let Some(c) = creator else {
        return Ok(StreamingAccountStatus::logged_out(StreamingPlatform::Tx));
    };
    Ok(StreamingAccountStatus {
        platform: StreamingPlatform::Tx,
        logged_in: true,
        username: c.get("nick").and_then(Value::as_str).map(String::from),
        user_id: Some(uin),
        avatar_url: upgrade_https(c.get("headpic").and_then(Value::as_str).map(String::from)),
        is_vip: c.get("is_vip").and_then(Value::as_i64).unwrap_or(0) > 0,
        vip_label: None,
    })
}

pub async fn resolve_play_url(
    client: &reqwest::Client,
    song_mid: &str,
    cookie: Option<&str>,
) -> Result<ResolvedPlayUrl, String> {
    let mid = song_mid.trim();
    let uin = cookie.and_then(qq_uin).unwrap_or_else(|| "0".into());
    let files = [
        format!("RS01{mid}.flac"),
        format!("F000{mid}.flac"),
        format!("M800{mid}.mp3"),
        format!("M500{mid}.mp3"),
    ];
    let mids = vec![mid; files.len()];
    let data = musicu_authed(
        client,
        "vkey.GetVkeyServer",
        "CgiGetVkey",
        json!({
            "guid": "hibiki0001", "songmid": mids, "songtype": [0, 0, 0, 0],
            "uin": uin, "loginflag": 1, "platform": "20", "filename": files,
        }),
        cookie,
    )
    .await?;
    parse_vkey_response(&data)
}

pub fn parse_vkey_response(data: &Value) -> Result<ResolvedPlayUrl, String> {
    let sip = data
        .pointer("/sip/0")
        .and_then(Value::as_str)
        .unwrap_or("https://dl.stream.qqmusic.qq.com/");
    let infos = data
        .get("midurlinfo")
        .and_then(Value::as_array)
        .ok_or_else(|| "QQ Music vkey missing".to_string())?;
    for item in infos {
        let Some(purl) = item
            .get("purl")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let filename = item.get("filename").and_then(Value::as_str).unwrap_or("");
        let is_trial = filename.starts_with("RS02")
            || filename.starts_with("O4M")
            || filename.contains("_try");
        let quality = if filename.starts_with("RS01") {
            "hires"
        } else if filename.starts_with("F000") {
            "flac"
        } else if filename.starts_with("M800") {
            "320k"
        } else {
            "128k"
        };
        let codec = if filename.ends_with(".flac") {
            "flac"
        } else {
            "mp3"
        };
        let base = sip.trim_end_matches('/');
        let url = format!("{base}/{}", purl.trim_start_matches('/'));
        return Ok(ResolvedPlayUrl {
            url: upgrade_https(Some(url.clone())).unwrap_or(url),
            backup_urls: Vec::new(),
            headers: HashMap::from([("Referer".into(), REFERER.into())]),
            quality: quality.into(),
            codec: Some(codec.into()),
            mime_type: Some(format!("audio/{codec}")),
            is_trial,
            trial_duration_ms: is_trial.then_some(30_000),
            source: "qq".into(),
        });
    }
    Err("QQ Music track requires login or VIP".into())
}

async fn fetch_raw_playlists(
    client: &reqwest::Client,
    cookie: &str,
) -> Result<Vec<(StreamingPlaylist, Option<i64>)>, String> {
    let uin = qq_uin(cookie).ok_or_else(|| "Missing QQ uin cookie".to_string())?;
    let data = client
        .get(HOMEPAGE_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .header("Referer", REFERER)
        .header("Cookie", cookie)
        .query(&[
            ("cid", "205360838"),
            ("ct", "20"),
            ("userid", uin.as_str()),
            ("reqfrom", "1"),
            ("reqtype", "0"),
            ("format", "json"),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json::<Value>()
        .await
        .map_err(|e| e.to_string())?;
    let lists = data
        .pointer("/data/mydiss/list")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    Ok(lists
        .into_iter()
        .enumerate()
        .filter_map(|(idx, p)| {
            let id = p.get("dissid").and_then(|v| {
                v.as_str()
                    .map(String::from)
                    .or_else(|| v.as_i64().map(|n| n.to_string()))
            })?;
            let dir_id = p
                .get("dirid")
                .and_then(|v| v.as_i64().or_else(|| v.as_str()?.parse().ok()));
            let name = p.get("title").and_then(Value::as_str)?.to_string();
            let playlist = StreamingPlaylist {
                platform: StreamingPlatform::Tx,
                id,
                name,
                cover_url: upgrade_https(p.get("picurl").and_then(Value::as_str).map(String::from)),
                track_count: p.get("song_cnt").and_then(Value::as_u64).unwrap_or(0) as u32,
                is_liked: dir_id == Some(201) || (dir_id.is_none() && idx == 0),
                creator: None,
            };
            Some((playlist, dir_id))
        })
        .collect())
}

pub async fn fetch_playlists(
    client: &reqwest::Client,
    cookie: &str,
) -> Result<Vec<StreamingPlaylist>, String> {
    Ok(fetch_raw_playlists(client, cookie)
        .await?
        .into_iter()
        .map(|(playlist, _)| playlist)
        .collect())
}

async fn qq_write(
    client: &reqwest::Client,
    module: &str,
    method: &str,
    param: Value,
    cookie: &str,
) -> Result<Value, String> {
    let data = musicu_authed(client, module, method, param, Some(cookie)).await?;
    let top_code = data.get("code").and_then(Value::as_i64).unwrap_or(-1);
    let req_code = data
        .pointer("/req/code")
        .and_then(Value::as_i64)
        .unwrap_or(-1);
    let ret_code = data
        .pointer("/req/data/retCode")
        .and_then(Value::as_i64)
        .unwrap_or(0);
    if top_code != 0 || req_code != 0 || ret_code != 0 {
        let msg = data
            .pointer("/req/data/errMsg")
            .or_else(|| data.pointer("/req/data/msg"))
            .and_then(Value::as_str)
            .unwrap_or("request failed");
        return Err(format!(
            "QQ Music error ({top_code}/{req_code}/{ret_code}): {msg}"
        ));
    }
    Ok(data)
}

async fn resolve_playlist_meta(
    client: &reqwest::Client,
    cookie: &str,
    dissid: &str,
) -> Result<(i64, String), String> {
    let lists = fetch_raw_playlists(client, cookie).await?;
    let (pl, dir_id) = lists
        .into_iter()
        .find(|(pl, _)| pl.id == dissid)
        .ok_or_else(|| format!("QQ playlist {dissid} not found"))?;
    let dir_id = dir_id.ok_or_else(|| format!("QQ playlist {dissid} missing dirid"))?;
    Ok((dir_id, pl.name))
}

async fn resolve_song_ids(
    client: &reqwest::Client,
    cookie: &str,
    track_ids: &[String],
) -> Result<Vec<i64>, String> {
    let mut ids = Vec::with_capacity(track_ids.len());
    for raw in track_ids {
        if let Ok(num) = raw.parse::<i64>() {
            ids.push(num);
            continue;
        }
        let data = musicu_authed(
            client,
            "music.pf_song_detail_svr",
            "get_song_detail_yqq",
            json!({ "song_mid": raw, "song_type": 0 }),
            Some(cookie),
        )
        .await?;
        let id = data
            .pointer("/req/data/track_info/id")
            .and_then(Value::as_i64)
            .ok_or_else(|| format!("Unable to resolve QQ numeric songId for {raw}"))?;
        ids.push(id);
    }
    Ok(ids)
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
    let data = qq_write(
        client,
        "music.musicasset.PlaylistBaseWrite",
        "AddPlaylist",
        json!({ "bFmtUtf8": true, "dirName": trimmed }),
        cookie,
    )
    .await?;
    let id = data
        .pointer("/req/data/result/tid")
        .or_else(|| data.pointer("/req/data/result/dirId"))
        .and_then(|v| {
            v.as_i64()
                .map(|n| n.to_string())
                .or_else(|| v.as_str().map(String::from))
        })
        .ok_or_else(|| "QQ created playlist missing tid".to_string())?;
    Ok(StreamingPlaylist {
        platform: StreamingPlatform::Tx,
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
    dissid: &str,
    name: &str,
) -> Result<(), String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Playlist name is required".into());
    }
    let (dir_id, old_name) = resolve_playlist_meta(client, cookie, dissid).await?;
    qq_write(
        client,
        "music.musicasset.PlaylistBaseWrite",
        "EditPlaylist",
        json!({
            "bFmtUtf8": true,
            "dirId": dir_id,
            "dirName": old_name,
            "dirNewName": trimmed,
            "mask": 1
        }),
        cookie,
    )
    .await?;
    Ok(())
}

pub async fn delete_playlist(
    client: &reqwest::Client,
    cookie: &str,
    dissid: &str,
) -> Result<(), String> {
    let (dir_id, old_name) = resolve_playlist_meta(client, cookie, dissid).await?;
    qq_write(
        client,
        "music.musicasset.PlaylistBaseWrite",
        "DelPlaylist",
        json!({ "bFmtUtf8": true, "dirId": dir_id, "dirName": old_name }),
        cookie,
    )
    .await?;
    Ok(())
}

pub async fn modify_tracks(
    client: &reqwest::Client,
    cookie: &str,
    dissid: &str,
    track_ids: &[String],
    add: bool,
) -> Result<(), String> {
    if track_ids.is_empty() {
        return Ok(());
    }
    let (dir_id, _) = resolve_playlist_meta(client, cookie, dissid).await?;
    let tid = dissid
        .parse::<i64>()
        .map_err(|_| format!("Invalid QQ playlist id: {dissid}"))?;
    let song_ids = resolve_song_ids(client, cookie, track_ids).await?;
    let songs: Vec<Value> = song_ids
        .into_iter()
        .map(|song_id| json!({ "songId": song_id, "songType": 0 }))
        .collect();
    qq_write(
        client,
        "music.musicasset.PlaylistDetailWrite",
        if add { "AddSonglist" } else { "DelSonglist" },
        json!({ "bFmtUtf8": true, "dirId": dir_id, "tid": tid, "v_songInfo": songs }),
        cookie,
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
    let song_ids = resolve_song_ids(client, cookie, &[track_id.to_string()]).await?;
    let liked_tid = fetch_raw_playlists(client, cookie)
        .await?
        .into_iter()
        .find(|(pl, dir_id)| *dir_id == Some(201) || pl.is_liked)
        .and_then(|(pl, _)| pl.id.parse::<i64>().ok());
    let mut param = json!({
        "bFmtUtf8": true,
        "dirId": 201,
        "v_songInfo": [{ "songId": song_ids[0], "songType": 0 }]
    });
    if let (Some(tid), Some(obj)) = (liked_tid, param.as_object_mut()) {
        obj.insert("tid".into(), json!(tid));
    }
    qq_write(
        client,
        "music.musicasset.PlaylistDetailWrite",
        if like { "AddSonglist" } else { "DelSonglist" },
        param,
        cookie,
    )
    .await?;
    Ok(())
}

pub async fn fetch_playlist_tracks(
    client: &reqwest::Client,
    cookie: &str,
    dissid: &str,
) -> Result<StreamingPlaylistDetail, String> {
    let data = client
        .get(CDINFO_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .header("Referer", REFERER)
        .header("Cookie", cookie)
        .query(&[
            ("type", "1"),
            ("json", "1"),
            ("utf8", "1"),
            ("disstid", dissid),
            ("format", "json"),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json::<Value>()
        .await
        .map_err(|e| e.to_string())?;
    let cd = data.pointer("/cdlist/0").cloned().unwrap_or(Value::Null);
    let playlist = StreamingPlaylist {
        platform: StreamingPlatform::Tx,
        id: dissid.to_string(),
        name: cd
            .get("dissname")
            .and_then(Value::as_str)
            .unwrap_or("Playlist")
            .to_string(),
        cover_url: upgrade_https(cd.get("logo").and_then(Value::as_str).map(String::from)),
        track_count: cd.get("songnum").and_then(Value::as_u64).unwrap_or(0) as u32,
        is_liked: false,
        creator: cd.get("nickname").and_then(Value::as_str).map(String::from),
    };
    let tracks = cd
        .get("songlist")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(parse_song_value).collect())
        .unwrap_or_default();
    Ok(StreamingPlaylistDetail { playlist, tracks })
}

pub async fn fetch_daily_recommend(
    client: &reqwest::Client,
    cookie: &str,
) -> Result<Vec<StreamingTrack>, String> {
    let data = musicu_authed(
        client,
        "music.recommend.TrackInfo",
        "GetDailyRecommend",
        json!({}),
        Some(cookie),
    )
    .await?;
    Ok(data
        .pointer("/tracks")
        .or_else(|| data.pointer("/songlist"))
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(parse_song_value).collect())
        .unwrap_or_default())
}

async fn resolve_song_numeric_id(
    client: &reqwest::Client,
    cookie: &str,
    song_mid: &str,
) -> Option<String> {
    let data = musicu_authed(
        client,
        "music.pf_song_detail_svr",
        "get_song_detail_yqq",
        json!({ "song_mid": song_mid }),
        Some(cookie),
    )
    .await
    .ok()?;
    data.pointer("/track_info/id")
        .and_then(|v| {
            v.as_i64()
                .map(|n| n.to_string())
                .or_else(|| v.as_str().map(String::from))
        })
        .filter(|s| !s.is_empty() && s != "0")
}

pub async fn report_play(
    client: &reqwest::Client,
    cookie: &str,
    song_mid: &str,
    numeric_id: Option<&str>,
    played_secs: u64,
) -> Result<(), String> {
    let uin = qq_uin(cookie).ok_or_else(|| "Missing QQ uin".to_string())?;
    let gtk = qq_key(cookie).map_or(5381, |k| hash33(&k)).to_string();
    let resolved_id = match numeric_id.filter(|s| !s.trim().is_empty()) {
        Some(id) => id.to_string(),
        None => resolve_song_numeric_id(client, cookie, song_mid)
            .await
            .unwrap_or_default(),
    };
    let resp = client
        .post(REPORT_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .header("Referer", REFERER)
        .header("Cookie", cookie)
        .form(&[
            ("g_tk", gtk.as_str()),
            ("g_tk_new_20200303", gtk.as_str()),
            ("loginUin", uin.as_str()),
            ("uin", uin.as_str()),
            ("songmid", song_mid),
            ("songid", resolved_id.as_str()),
            ("playtime", &played_secs.max(1).to_string()),
            ("format", "json"),
            ("inCharset", "utf8"),
            ("outCharset", "utf-8"),
            ("notice", "0"),
            ("platform", "yqq.json"),
            ("needNewCode", "0"),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("QQ report HTTP {}", resp.status().as_u16()));
    }
    let text = resp.text().await.map_err(|e| e.to_string())?;
    if let Ok(data) = serde_json::from_str::<Value>(&text) {
        let code = data
            .get("code")
            .or_else(|| data.get("retcode"))
            .and_then(Value::as_i64)
            .unwrap_or(0);
        if code != 0 {
            let msg = data
                .get("msg")
                .or_else(|| data.get("message"))
                .and_then(Value::as_str)
                .unwrap_or("");
            return Err(if msg.is_empty() {
                format!("QQ scrobble error {code}")
            } else {
                format!("QQ scrobble error {code}: {msg}")
            });
        }
    }
    Ok(())
}

fn poll_res(status: &str, message: String) -> StreamingQrPollResult {
    StreamingQrPollResult {
        status: status.into(),
        message,
        auth: None,
    }
}

fn parse_ptui_cb(raw: &str) -> Vec<String> {
    let Some(start) = raw.find('(') else {
        return Vec::new();
    };
    let Some(end) = raw.rfind(')') else {
        return Vec::new();
    };
    raw[start + 1..end]
        .split(',')
        .map(|s| s.trim().trim_matches('\'').to_string())
        .collect()
}

fn extract_js_var(raw: &str, name: &str) -> Option<String> {
    let after = raw.split(&format!("window.{name}=")).nth(1)?;
    let val = after.split(';').next()?.trim().trim_matches(['\'', '"']);
    (!val.is_empty()).then(|| val.to_string())
}
