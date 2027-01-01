use super::model::{
    StreamingAccountStatus, StreamingPlatform, StreamingQrCode, StreamingQrPollResult,
};
use super::providers::{
    bilibili, bilibili_account, crypto::now_secs, kugou_account, netease_account, qq_account,
};
use crate::credentials::{credential_get, credential_remove, credential_set};
use crate::settings::SettingsStore;
use futures_util::future::join_all;
use parking_lot::{Mutex, RwLock};
use std::collections::BTreeMap;
use std::sync::Arc;

const STATUS_TTL_SECS: u64 = 120;
const LEGACY_BILI_CRED_KEY: &str = "bilibili_cookie";
const LEGACY_BILI_SETTINGS_KEY: &str = "bilibili_auth_cookie";

#[derive(Default)]
struct PlatformSlot {
    cookie: Option<String>,
    loaded: bool,
    cached_status: Option<(StreamingAccountStatus, u64)>,
}

#[derive(Default)]
pub struct StreamingAuthManager {
    settings: Mutex<Option<Arc<SettingsStore>>>,
    slots: RwLock<BTreeMap<StreamingPlatform, PlatformSlot>>,
}

impl StreamingAuthManager {
    pub fn set_settings_store(&self, store: Arc<SettingsStore>) {
        *self.settings.lock() = Some(store);
        let mut slots = self.slots.write();
        for slot in slots.values_mut() {
            slot.loaded = false;
        }
    }

    pub fn cookie_header(&self, platform: StreamingPlatform) -> Option<String> {
        if !platform.supports_account() {
            return None;
        }
        self.ensure_loaded(platform);
        self.slots
            .read()
            .get(&platform)
            .and_then(|s| s.cookie.clone())
            .filter(|c| !c.trim().is_empty())
    }

    pub fn logged_in_platforms(&self, candidates: &[StreamingPlatform]) -> Vec<StreamingPlatform> {
        candidates
            .iter()
            .copied()
            .filter(|&p| self.cookie_header(p).is_some())
            .collect()
    }

    pub fn save_cookie(&self, platform: StreamingPlatform, cookie: &str) {
        let trimmed = cookie.trim().to_string();
        if trimmed.is_empty() || !platform.supports_account() {
            return;
        }
        {
            let mut slots = self.slots.write();
            let slot = slots.entry(platform).or_default();
            slot.cookie = Some(trimmed.clone());
            slot.loaded = true;
            slot.cached_status = None;
        }
        if let Some(store) = self.settings.lock().clone() {
            let key = cred_key(platform);
            if credential_set(store.dir(), &key, &trimmed).is_ok()
                && platform == StreamingPlatform::Bili
            {
                let _ = credential_remove(store.dir(), LEGACY_BILI_CRED_KEY);
                let _ = store.delete(LEGACY_BILI_SETTINGS_KEY);
            }
        }
        if platform == StreamingPlatform::Bili {
            bilibili::invalidate_wbi_cache();
        }
    }

    pub fn logout(&self, platform: StreamingPlatform) {
        if !platform.supports_account() {
            return;
        }
        {
            let mut slots = self.slots.write();
            let slot = slots.entry(platform).or_default();
            slot.cookie = None;
            slot.loaded = true;
            slot.cached_status = None;
        }
        if let Some(store) = self.settings.lock().clone() {
            let _ = credential_remove(store.dir(), &cred_key(platform));
            if platform == StreamingPlatform::Bili {
                let _ = credential_remove(store.dir(), LEGACY_BILI_CRED_KEY);
                let _ = store.delete(LEGACY_BILI_SETTINGS_KEY);
            }
        }
        if platform == StreamingPlatform::Bili {
            bilibili::invalidate_wbi_cache();
        }
    }

    pub async fn generate_qr(
        &self,
        client: &reqwest::Client,
        platform: StreamingPlatform,
        channel: Option<&str>,
    ) -> Result<StreamingQrCode, String> {
        match platform {
            StreamingPlatform::Wy => netease_account::generate_qr(client).await,
            StreamingPlatform::Tx => qq_account::generate_qr(client, channel).await,
            StreamingPlatform::Kg => kugou_account::generate_qr(client).await,
            StreamingPlatform::Bili => bilibili_account::generate_qr(client).await,
        }
    }

    pub async fn poll_qr(
        &self,
        client: &reqwest::Client,
        platform: StreamingPlatform,
        qrcode_key: &str,
    ) -> Result<StreamingQrPollResult, String> {
        let (result, cookie) = match platform {
            StreamingPlatform::Wy => netease_account::poll_qr(client, qrcode_key).await?,
            StreamingPlatform::Tx => qq_account::poll_qr(client, qrcode_key).await?,
            StreamingPlatform::Kg => kugou_account::poll_qr(client, qrcode_key).await?,
            StreamingPlatform::Bili => bilibili_account::poll_qr(client, qrcode_key).await?,
        };
        if let Some(raw_cookie) = cookie.filter(|c| !c.trim().is_empty()) {
            self.save_cookie(platform, &raw_cookie);
            let auth = fetch_account_status(client, platform, &raw_cookie)
                .await
                .unwrap_or_else(|_| StreamingAccountStatus::logged_out(platform));
            if auth.logged_in {
                self.cache_status(platform, auth.clone());
            }
            return Ok(StreamingQrPollResult {
                auth: Some(auth),
                ..result
            });
        }
        Ok(result)
    }

    pub async fn status(
        &self,
        client: &reqwest::Client,
        platform: StreamingPlatform,
        refresh: bool,
    ) -> StreamingAccountStatus {
        let Some(cookie) = self.cookie_header(platform) else {
            return StreamingAccountStatus::logged_out(platform);
        };
        let now = now_secs();
        if !refresh {
            if let Some((cached, ts)) = self
                .slots
                .read()
                .get(&platform)
                .and_then(|s| s.cached_status.as_ref())
            {
                if now.saturating_sub(*ts) < STATUS_TTL_SECS {
                    return cached.clone();
                }
            }
        }
        match fetch_account_status(client, platform, &cookie).await {
            Ok(status) => {
                self.cache_status(platform, status.clone());
                status
            }
            Err(_) => self
                .slots
                .read()
                .get(&platform)
                .and_then(|s| s.cached_status.as_ref().map(|(st, _)| st.clone()))
                .unwrap_or_else(|| StreamingAccountStatus::logged_out(platform)),
        }
    }

    pub async fn all_statuses(
        &self,
        client: &reqwest::Client,
        refresh: bool,
    ) -> BTreeMap<String, StreamingAccountStatus> {
        let futs = StreamingPlatform::ACCOUNT_PLATFORMS
            .into_iter()
            .map(|p| async move { (p.code().to_string(), self.status(client, p, refresh).await) });
        join_all(futs).await.into_iter().collect()
    }

    fn cache_status(&self, platform: StreamingPlatform, status: StreamingAccountStatus) {
        let mut slots = self.slots.write();
        slots.entry(platform).or_default().cached_status = Some((status, now_secs()));
    }

    fn ensure_loaded(&self, platform: StreamingPlatform) {
        if self.slots.read().get(&platform).is_some_and(|s| s.loaded) {
            return;
        }
        let store = self.settings.lock().clone();
        let key = cred_key(platform);
        let mut loaded = store
            .as_ref()
            .and_then(|s| credential_get(s.dir(), &key).ok().flatten())
            .filter(|v| !v.trim().is_empty());
        if loaded.is_none() && platform == StreamingPlatform::Bili {
            loaded = migrate_legacy_bili_cookie(store.as_ref(), &key);
        }
        let mut slots = self.slots.write();
        let slot = slots.entry(platform).or_default();
        if loaded.is_some() {
            slot.cookie = loaded;
        }
        slot.loaded = true;
    }
}

fn cred_key(platform: StreamingPlatform) -> String {
    format!("streaming:{}:cookie", platform.code())
}

fn migrate_legacy_bili_cookie(store: Option<&Arc<SettingsStore>>, new_key: &str) -> Option<String> {
    let s = store?;
    let legacy = credential_get(s.dir(), LEGACY_BILI_CRED_KEY)
        .ok()
        .flatten()
        .filter(|v| !v.trim().is_empty())
        .or_else(|| {
            s.get(LEGACY_BILI_SETTINGS_KEY)
                .and_then(|v| v.as_str().map(str::to_string))
                .filter(|v| !v.trim().is_empty())
        })?;
    if credential_set(s.dir(), new_key, &legacy).is_ok() {
        let _ = credential_remove(s.dir(), LEGACY_BILI_CRED_KEY);
        let _ = s.delete(LEGACY_BILI_SETTINGS_KEY);
    }
    Some(legacy)
}

async fn fetch_account_status(
    client: &reqwest::Client,
    platform: StreamingPlatform,
    cookie: &str,
) -> Result<StreamingAccountStatus, String> {
    match platform {
        StreamingPlatform::Wy => netease_account::fetch_status(client, cookie).await,
        StreamingPlatform::Tx => qq_account::fetch_status(client, cookie).await,
        StreamingPlatform::Kg => kugou_account::fetch_status(client, cookie).await,
        StreamingPlatform::Bili => bilibili_account::fetch_status(client, cookie).await,
    }
}
