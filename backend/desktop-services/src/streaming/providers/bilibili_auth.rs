use super::{DESKTOP_UA, SEARCH_TIMEOUT};
use crate::credentials::{credential_get, credential_remove, credential_set};
use crate::settings::SettingsStore;
use crate::streaming::clean::upgrade_https;
use crate::streaming::model::{BilibiliAuthStatus, BilibiliQrCode, BilibiliQrPollResult};
use crate::streaming::providers::bilibili;
use parking_lot::{Mutex, RwLock};
use reqwest::header::{HeaderMap, SET_COOKIE};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use url::Url;

const QR_GENERATE_URL: &str = "https://passport.bilibili.com/x/passport-login/web/qrcode/generate";
const QR_POLL_URL: &str = "https://passport.bilibili.com/x/passport-login/web/qrcode/poll";
const NAV_URL: &str = "https://api.bilibili.com/x/web-interface/nav";
const REFERER: &str = "https://www.bilibili.com/";
const KEYRING_KEY: &str = "bilibili_cookie";
const SETTINGS_FALLBACK_KEY: &str = "bilibili_auth_cookie";
const STATUS_TTL_SECS: u64 = 120;
const AUTH_COOKIE_KEYS: [&str; 5] = [
    "SESSDATA",
    "bili_jct",
    "DedeUserID",
    "DedeUserID__ckMd5",
    "sid",
];

#[derive(Default)]
pub struct BilibiliAuthManager {
    settings: Mutex<Option<Arc<SettingsStore>>>,
    cookie: RwLock<Option<String>>,
    loaded_from_storage: AtomicBool,
    cached_status: RwLock<Option<(BilibiliAuthStatus, u64)>>,
}

impl BilibiliAuthManager {
    pub fn set_settings_store(&self, store: Arc<SettingsStore>) {
        *self.settings.lock() = Some(store);
        self.loaded_from_storage.store(false, Ordering::Release);
    }

    pub fn cookie_header(&self) -> Option<String> {
        self.ensure_loaded();
        self.cookie.read().clone().filter(|s| !s.is_empty())
    }

    fn ensure_loaded(&self) {
        if self.loaded_from_storage.load(Ordering::Acquire) {
            return;
        }
        let store = self.settings.lock().clone();
        let from_creds = store
            .as_ref()
            .and_then(|s| credential_get(s.dir(), KEYRING_KEY).ok().flatten())
            .filter(|s| !s.trim().is_empty());
        let loaded = from_creds.or_else(|| {
            let legacy = store
                .as_ref()
                .and_then(|s| s.get(SETTINGS_FALLBACK_KEY))
                .and_then(|v| v.as_str().map(str::to_string))
                .filter(|s| !s.trim().is_empty());
            if let (Some(ref cookie), Some(ref s)) = (&legacy, &store) {
                if credential_set(s.dir(), KEYRING_KEY, cookie).is_ok() {
                    let _ = s.delete(SETTINGS_FALLBACK_KEY);
                }
            }
            legacy
        });
        if loaded.is_some() {
            *self.cookie.write() = loaded;
        }
        self.loaded_from_storage.store(true, Ordering::Release);
    }

    fn save_cookie(&self, cookie: &str) {
        *self.cookie.write() = Some(cookie.to_string());
        self.loaded_from_storage.store(true, Ordering::Release);
        *self.cached_status.write() = None;
        if let Some(store) = self.settings.lock().clone() {
            if credential_set(store.dir(), KEYRING_KEY, cookie).is_err() {
                let _ = store.set(SETTINGS_FALLBACK_KEY, json!(cookie));
            } else {
                let _ = store.delete(SETTINGS_FALLBACK_KEY);
            }
        }
    }

    pub fn logout(&self) {
        *self.cookie.write() = None;
        *self.cached_status.write() = None;
        self.loaded_from_storage.store(true, Ordering::Release);
        if let Some(store) = self.settings.lock().clone() {
            let _ = credential_remove(store.dir(), KEYRING_KEY);
            let _ = store.delete(SETTINGS_FALLBACK_KEY);
        }
        bilibili::invalidate_wbi_cache();
    }

    pub async fn generate_qr(&self, client: &reqwest::Client) -> Result<BilibiliQrCode, String> {
        let resp = client
            .get(QR_GENERATE_URL)
            .timeout(SEARCH_TIMEOUT)
            .header("User-Agent", DESKTOP_UA)
            .header("Referer", REFERER)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("Bilibili QR HTTP {}", resp.status().as_u16()));
        }
        let data = resp.json::<Value>().await.map_err(|e| e.to_string())?;
        let code = data.get("code").and_then(Value::as_i64).unwrap_or(-1);
        if code != 0 {
            return Err(format!("Bilibili QR API error {code}"));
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
        Ok(BilibiliQrCode {
            url: url.to_string(),
            qrcode_key: qrcode_key.to_string(),
        })
    }

    pub async fn poll_qr(
        &self,
        client: &reqwest::Client,
        qrcode_key: &str,
    ) -> Result<BilibiliQrPollResult, String> {
        let resp = client
            .get(QR_POLL_URL)
            .timeout(SEARCH_TIMEOUT)
            .header("User-Agent", DESKTOP_UA)
            .header("Referer", REFERER)
            .query(&[("qrcode_key", qrcode_key)])
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("Bilibili QR poll HTTP {}", resp.status().as_u16()));
        }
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
        match poll_code {
            86101 => Ok(BilibiliQrPollResult {
                status: "waiting".into(),
                message,
                auth: None,
            }),
            86090 => Ok(BilibiliQrPollResult {
                status: "scanned".into(),
                message,
                auth: None,
            }),
            86038 => Ok(BilibiliQrPollResult {
                status: "expired".into(),
                message,
                auth: None,
            }),
            0 => {
                let redirect_url = body
                    .pointer("/data/url")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let cookie = parse_cookie_from_headers_and_url(&headers, redirect_url);
                if cookie.is_empty() {
                    return Err("Bilibili login succeeded but returned no session cookie".into());
                }
                self.save_cookie(&cookie);
                bilibili::invalidate_wbi_cache();
                let auth = self
                    .fetch_nav_status(client, &cookie)
                    .await
                    .unwrap_or_default();
                if auth.logged_in {
                    *self.cached_status.write() = Some((auth.clone(), bilibili::now_secs()));
                }
                Ok(BilibiliQrPollResult {
                    status: "confirmed".into(),
                    message,
                    auth: Some(auth),
                })
            }
            _ => Err(format!("Bilibili QR poll error {poll_code}")),
        }
    }

    pub async fn status(&self, client: &reqwest::Client, refresh: bool) -> BilibiliAuthStatus {
        let Some(cookie) = self.cookie_header() else {
            return BilibiliAuthStatus::default();
        };
        let now = bilibili::now_secs();
        if !refresh {
            if let Some((cached, ts)) = self.cached_status.read().as_ref() {
                if now.saturating_sub(*ts) < STATUS_TTL_SECS {
                    return cached.clone();
                }
            }
        }
        let status = match self.fetch_nav_status(client, &cookie).await {
            Ok(s) => s,
            Err(_) => {
                return self
                    .cached_status
                    .read()
                    .as_ref()
                    .map(|(s, _)| s.clone())
                    .unwrap_or_default();
            }
        };
        *self.cached_status.write() = Some((status.clone(), now));
        status
    }

    async fn fetch_nav_status(
        &self,
        client: &reqwest::Client,
        cookie: &str,
    ) -> Result<BilibiliAuthStatus, String> {
        let resp = client
            .get(NAV_URL)
            .timeout(SEARCH_TIMEOUT)
            .header("User-Agent", DESKTOP_UA)
            .header("Referer", REFERER)
            .header("Cookie", cookie)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("Bilibili nav HTTP {}", resp.status().as_u16()));
        }
        let data = resp.json::<Value>().await.map_err(|e| e.to_string())?;
        Ok(parse_nav_status(&data))
    }
}

pub fn parse_cookie_from_headers_and_url(headers: &HeaderMap, redirect_url: &str) -> String {
    let mut jar: BTreeMap<String, String> = BTreeMap::new();
    for raw in headers.get_all(SET_COOKIE).iter() {
        let Ok(text) = raw.to_str() else { continue };
        let Some(pair) = text.split(';').next() else {
            continue;
        };
        let Some((k, v)) = pair.split_once('=') else {
            continue;
        };
        let key = k.trim();
        let val = v.trim();
        if AUTH_COOKIE_KEYS.contains(&key) && !val.is_empty() {
            jar.insert(key.to_string(), val.to_string());
        }
    }
    if let Ok(parsed) = Url::parse(redirect_url) {
        for (k, v) in parsed.query_pairs() {
            if AUTH_COOKIE_KEYS.contains(&k.as_ref()) && !v.is_empty() {
                jar.entry(k.into_owned()).or_insert_with(|| v.into_owned());
            }
        }
    }
    AUTH_COOKIE_KEYS
        .iter()
        .filter_map(|k| jar.get(*k).map(|v| format!("{k}={v}")))
        .collect::<Vec<_>>()
        .join("; ")
}

pub fn parse_nav_status(data: &Value) -> BilibiliAuthStatus {
    let is_login = data
        .pointer("/data/isLogin")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if !is_login {
        return BilibiliAuthStatus::default();
    }
    let username = data
        .pointer("/data/uname")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let mid = data.pointer("/data/mid").and_then(Value::as_u64);
    let avatar_url = upgrade_https(
        data.pointer("/data/face")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(String::from),
    );
    let is_vip = data
        .pointer("/data/vipStatus")
        .and_then(Value::as_i64)
        .unwrap_or(0)
        == 1;
    let vip_label = data
        .pointer("/data/vip_label/text")
        .or_else(|| data.pointer("/data/vip/label/text"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(String::from);
    BilibiliAuthStatus {
        logged_in: true,
        username,
        mid,
        avatar_url,
        is_vip,
        vip_label,
    }
}
