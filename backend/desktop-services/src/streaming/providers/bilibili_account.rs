use super::crypto::{cookie_value, parse_set_cookies};
use super::{DESKTOP_UA, SEARCH_TIMEOUT};
use crate::streaming::clean::upgrade_https;
use crate::streaming::model::{
    StreamingAccountStatus, StreamingPlatform, StreamingQrCode, StreamingQrPollResult,
};
use crate::streaming::providers::bilibili;
use serde_json::Value;
use url::Url;

const QR_GENERATE_URL: &str = "https://passport.bilibili.com/x/passport-login/web/qrcode/generate";
const QR_POLL_URL: &str = "https://passport.bilibili.com/x/passport-login/web/qrcode/poll";
const NAV_URL: &str = "https://api.bilibili.com/x/web-interface/nav";
const HEARTBEAT_URL: &str = "https://api.bilibili.com/x/click-interface/web/heartbeat";
const REFERER: &str = "https://www.bilibili.com/";
const AUTH_COOKIE_KEYS: [&str; 5] = [
    "SESSDATA",
    "bili_jct",
    "DedeUserID",
    "DedeUserID__ckMd5",
    "sid",
];

pub async fn generate_qr(client: &reqwest::Client) -> Result<StreamingQrCode, String> {
    let resp = client
        .get(QR_GENERATE_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .header("Referer", REFERER)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let data = resp.json::<Value>().await.map_err(|e| e.to_string())?;
    if data.get("code").and_then(Value::as_i64) != Some(0) {
        return Err(format!("Bilibili QR API error {:?}", data.get("code")));
    }
    let url = data
        .pointer("/data/url")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Bilibili QR URL missing".to_string())?;
    let qrcode_key = data
        .pointer("/data/qrcode_key")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Bilibili QR key missing".to_string())?;
    Ok(StreamingQrCode {
        platform: StreamingPlatform::Bili,
        url: url.to_string(),
        qrcode_key: qrcode_key.to_string(),
        image_base64: None,
    })
}

pub async fn poll_qr(
    client: &reqwest::Client,
    qrcode_key: &str,
) -> Result<(StreamingQrPollResult, Option<String>), String> {
    let resp = client
        .get(QR_POLL_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .header("Referer", REFERER)
        .query(&[("qrcode_key", qrcode_key)])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let headers = resp.headers().clone();
    let body = resp.json::<Value>().await.map_err(|e| e.to_string())?;
    let poll_code = body
        .pointer("/data/code")
        .and_then(Value::as_i64)
        .unwrap_or(-1);
    let message = body
        .pointer("/data/message")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let status = match poll_code {
        86101 => "waiting",
        86090 => "scanned",
        86038 => "expired",
        0 => {
            let redirect_url = body
                .pointer("/data/url")
                .and_then(Value::as_str)
                .unwrap_or("");
            let cookie = parse_bili_cookie(&headers, redirect_url);
            if cookie.is_empty() {
                return Err("Bilibili login succeeded without session cookie".into());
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
        _ => return Err(format!("Bilibili QR poll error {poll_code}")),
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
    let data = client
        .get(NAV_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .header("Referer", REFERER)
        .header("Cookie", cookie)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json::<Value>()
        .await
        .map_err(|e| e.to_string())?;
    Ok(parse_nav_status(&data))
}

pub async fn report_heartbeat(
    client: &reqwest::Client,
    cookie: &str,
    bvid: &str,
    cid: Option<u64>,
    played_secs: u64,
) -> Result<(), String> {
    let target_cid = match cid.filter(|&c| c > 0) {
        Some(c) => c,
        None => bilibili::fetch_pages(client, bvid)
            .await?
            .first()
            .map(|p| p.cid)
            .ok_or_else(|| "Bilibili video has no pages".to_string())?,
    };
    let csrf = cookie_value(cookie, "bili_jct")
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Missing Bilibili bili_jct cookie".to_string())?;
    let played = played_secs.max(1);
    let now_secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    let start_ts = now_secs.saturating_sub(played);
    let referer = format!("https://www.bilibili.com/video/{bvid}");
    let data = client
        .post(HEARTBEAT_URL)
        .timeout(SEARCH_TIMEOUT)
        .header("User-Agent", DESKTOP_UA)
        .header("Origin", "https://www.bilibili.com")
        .header("Referer", referer)
        .header("Cookie", cookie)
        .form(&[
            ("bvid", bvid.to_string()),
            ("cid", target_cid.to_string()),
            ("played_time", played.to_string()),
            ("real_played_time", played.to_string()),
            ("realtime", played.to_string()),
            ("start_ts", start_ts.to_string()),
            ("type", "3".into()),
            ("dt", "2".into()),
            ("play_type", "0".into()),
            ("csrf", csrf),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json::<Value>()
        .await
        .map_err(|e| e.to_string())?;
    let code = data.get("code").and_then(Value::as_i64).unwrap_or(-1);
    if code != 0 {
        let msg = data.get("message").and_then(Value::as_str).unwrap_or("");
        return Err(if msg.is_empty() {
            format!("Bilibili heartbeat error {code}")
        } else {
            format!("Bilibili heartbeat error {code}: {msg}")
        });
    }
    Ok(())
}

pub fn parse_bili_cookie(headers: &reqwest::header::HeaderMap, redirect_url: &str) -> String {
    let base = parse_set_cookies(headers, Some(&AUTH_COOKIE_KEYS));
    let mut extras = Vec::new();
    if let Ok(parsed) = Url::parse(redirect_url) {
        for (k, v) in parsed.query_pairs() {
            if AUTH_COOKIE_KEYS.contains(&k.as_ref())
                && !v.is_empty()
                && cookie_value(&base, &k).is_none()
            {
                extras.push((k.into_owned(), v.into_owned()));
            }
        }
    }
    super::crypto::merge_cookie_map(&base, &extras)
}

pub fn parse_nav_status(data: &Value) -> StreamingAccountStatus {
    let is_login = data
        .pointer("/data/isLogin")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if !is_login {
        return StreamingAccountStatus::logged_out(StreamingPlatform::Bili);
    }
    StreamingAccountStatus {
        platform: StreamingPlatform::Bili,
        logged_in: true,
        username: data
            .pointer("/data/uname")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(String::from),
        user_id: data
            .pointer("/data/mid")
            .and_then(Value::as_u64)
            .map(|id| id.to_string()),
        avatar_url: upgrade_https(
            data.pointer("/data/face")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(String::from),
        ),
        is_vip: data
            .pointer("/data/vipStatus")
            .and_then(Value::as_i64)
            .unwrap_or(0)
            == 1,
        vip_label: data
            .pointer("/data/vip_label/text")
            .or_else(|| data.pointer("/data/vip/label/text"))
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(String::from),
    }
}
