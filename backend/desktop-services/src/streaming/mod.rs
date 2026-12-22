pub mod clean;
pub mod cleanup;
pub mod metadata;
pub mod model;
pub mod providers;
pub mod song_match;

pub use model::{
    BilibiliAuthStatus, BilibiliPage, BilibiliPlayUrl, BilibiliQrCode, BilibiliQrPollResult,
    EnrichedMetadata, MetadataEnrichRequest, PlatformError, SongAnchorHint, StreamingPlatform,
    StreamingQuality, StreamingSearchRequest, StreamingSearchResponse, StreamingTrack,
};

use crate::settings::SettingsStore;

use clean::similarity_score;
use futures_util::future::join_all;
use metadata::{metadata_budget_from_cover_bytes, EnrichmentCoordinator};
use music_local_store::Store;
use parking_lot::{Mutex, RwLock};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Semaphore;

const DEFAULT_META_BUDGET_BYTES: i64 = 512 * 1024 * 1024 / 10;
const ENRICH_CONCURRENCY: usize = 10;

pub struct StreamingService {
    store: Arc<Mutex<Option<Store>>>,
    client: RwLock<reqwest::Client>,
    enrich_gate: Arc<Semaphore>,
    coordinator: EnrichmentCoordinator,
    max_meta_bytes: AtomicI64,
    bili_auth: providers::bilibili_auth::BilibiliAuthManager,
}

impl StreamingService {
    pub fn new(store: Arc<Mutex<Option<Store>>>) -> Self {
        Self {
            store,
            client: RwLock::new(build_client(false)),
            enrich_gate: Arc::new(Semaphore::new(ENRICH_CONCURRENCY)),
            coordinator: EnrichmentCoordinator::default(),
            max_meta_bytes: AtomicI64::new(DEFAULT_META_BUDGET_BYTES),
            bili_auth: providers::bilibili_auth::BilibiliAuthManager::default(),
        }
    }

    pub fn set_settings_store(&self, store: Arc<SettingsStore>) {
        self.bili_auth.set_settings_store(store);
    }

    pub fn set_ignore_ssl(&self, ignore_ssl: bool) {
        *self.client.write() = build_client(ignore_ssl);
    }

    pub fn set_cover_cache_max_bytes(&self, cover_max_bytes: usize) {
        self.max_meta_bytes.store(
            metadata_budget_from_cover_bytes(cover_max_bytes),
            Ordering::Release,
        );
    }

    pub fn metadata_cache_stats(&self) -> (u64, usize) {
        self.store
            .lock()
            .as_ref()
            .and_then(|db| db.metadata_cache_stats().ok())
            .unwrap_or((0, 0))
    }

    pub fn clear_metadata_cache(&self) -> Result<(), String> {
        let mut guard = self.store.lock();
        if let Some(db) = guard.as_mut() {
            db.clear_metadata_cache().map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub async fn search(&self, req: StreamingSearchRequest) -> StreamingSearchResponse {
        let query = req.query.trim().to_string();
        let page = req.page.max(1);
        if query.is_empty() {
            return StreamingSearchResponse {
                items: Vec::new(),
                errors: Vec::new(),
                has_more: false,
                page,
            };
        }
        let limit = req.limit.clamp(1, 30);
        let client = self.client.read().clone();
        let targets: Vec<StreamingPlatform> = if req.platform.eq_ignore_ascii_case("all") {
            StreamingPlatform::ALL.to_vec()
        } else if let Some(p) = StreamingPlatform::from_code(&req.platform) {
            vec![p]
        } else {
            StreamingPlatform::ALL.to_vec()
        };
        let preserve_native_order = targets.len() == 1 && targets[0] == StreamingPlatform::Bili;

        let auth_cookie = self.bili_auth.cookie_header();
        let futures = targets.into_iter().map(|platform| {
            let c = client.clone();
            let q = query.clone();
            let cookie = auth_cookie.clone();
            async move {
                let res = match platform {
                    StreamingPlatform::Wy => {
                        providers::netease::search_songs(&c, &q, page, limit).await
                    }
                    StreamingPlatform::Tx => providers::qq::search_songs(&c, &q, page, limit).await,
                    StreamingPlatform::Kw => {
                        providers::kuwo::search_songs(&c, &q, page, limit).await
                    }
                    StreamingPlatform::Kg => {
                        providers::kugou::search_songs(&c, &q, page, limit).await
                    }
                    StreamingPlatform::Mg => {
                        providers::migu::search_songs(&c, &q, page, limit).await
                    }
                    StreamingPlatform::Bili => {
                        providers::bilibili::search_videos(
                            &c,
                            &q,
                            page,
                            limit,
                            req.music_only,
                            cookie.as_deref(),
                        )
                        .await
                    }
                };
                (platform, res)
            }
        });

        let mut items = Vec::new();
        let mut errors = Vec::new();
        let mut has_more = false;
        for (platform, outcome) in join_all(futures).await {
            match outcome {
                Ok((mut tracks, more)) => {
                    has_more |= more;
                    for t in &mut tracks {
                        let haystack = format!("{} {}", t.artists.join(" "), t.clean_title);
                        let title_score = similarity_score(&query, &t.clean_title);
                        let full_score = similarity_score(&query, &haystack);
                        t.score = Some(title_score.max(full_score));
                    }
                    items.extend(tracks);
                }
                Err(message) => errors.push(PlatformError { platform, message }),
            }
        }
        if !preserve_native_order {
            items.sort_by(|a, b| {
                b.score
                    .unwrap_or(0.0)
                    .partial_cmp(&a.score.unwrap_or(0.0))
                    .unwrap_or(std::cmp::Ordering::Equal)
            });
        }
        StreamingSearchResponse {
            items,
            errors,
            has_more,
            page,
        }
    }

    pub async fn bilibili_pages(&self, bvid: &str) -> Result<Vec<BilibiliPage>, String> {
        let trimmed = bvid.trim();
        if trimmed.is_empty() {
            return Err("bvid is required".into());
        }
        let client = self.client.read().clone();
        providers::bilibili::fetch_pages(&client, trimmed).await
    }

    pub async fn bilibili_related(&self, bvid: &str) -> Result<Vec<StreamingTrack>, String> {
        let trimmed = bvid.trim();
        if trimmed.is_empty() {
            return Err("bvid is required".into());
        }
        let client = self.client.read().clone();
        let auth_cookie = self.bili_auth.cookie_header();
        providers::bilibili::fetch_related_videos(&client, trimmed, auth_cookie.as_deref()).await
    }

    pub async fn bilibili_play_url(
        &self,
        bvid: &str,
        cid: Option<u64>,
    ) -> Result<BilibiliPlayUrl, String> {
        let trimmed = bvid.trim();
        if trimmed.is_empty() {
            return Err("bvid is required".into());
        }
        let client = self.client.read().clone();
        let auth_cookie = self.bili_auth.cookie_header();
        providers::bilibili::fetch_play_url(&client, trimmed, cid, auth_cookie.as_deref()).await
    }

    pub async fn bilibili_qr_generate(&self) -> Result<BilibiliQrCode, String> {
        let client = self.client.read().clone();
        self.bili_auth.generate_qr(&client).await
    }

    pub async fn bilibili_qr_poll(&self, qrcode_key: &str) -> Result<BilibiliQrPollResult, String> {
        let trimmed = qrcode_key.trim();
        if trimmed.is_empty() {
            return Err("qrcodeKey is required".into());
        }
        let client = self.client.read().clone();
        self.bili_auth.poll_qr(&client, trimmed).await
    }

    pub async fn bilibili_auth_status(&self, refresh: bool) -> BilibiliAuthStatus {
        let client = self.client.read().clone();
        self.bili_auth.status(&client, refresh).await
    }

    pub fn bilibili_auth_logout(&self) {
        self.bili_auth.logout();
    }

    pub async fn enrich_metadata(&self, req: MetadataEnrichRequest) -> EnrichedMetadata {
        let client = self.client.read().clone();
        let budget = self.max_meta_bytes.load(Ordering::Acquire);
        self.coordinator
            .enrich(&client, &self.store, &self.enrich_gate, budget, req)
            .await
    }
}

fn build_client(ignore_ssl: bool) -> reqwest::Client {
    reqwest::Client::builder()
        .danger_accept_invalid_certs(ignore_ssl)
        .connect_timeout(Duration::from_secs(4))
        .timeout(Duration::from_secs(8))
        .tcp_nodelay(true)
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

#[cfg(test)]
mod tests;
