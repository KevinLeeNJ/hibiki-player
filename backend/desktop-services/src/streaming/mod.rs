pub mod clean;
pub mod cleanup;
pub mod discover;
pub mod genres;
pub mod metadata;
pub mod model;
pub mod providers;
pub mod song_match;

pub use model::{
    BilibiliAuthStatus, BilibiliPage, BilibiliPlayUrl, BilibiliQrCode, BilibiliQrPollResult,
    EnrichedMetadata, MetadataCachedGenresItem, MetadataCachedGenresRequest,
    MetadataCachedGenresResponse, MetadataEnrichRequest, PlatformError, SongAnchorHint,
    StreamingAlbum, StreamingAlbumDetailRequest, StreamingAlbumDetailResponse,
    StreamingAlbumsResponse, StreamingArtist, StreamingArtistAlbumsRequest,
    StreamingArtistDetailRequest, StreamingArtistDetailResponse, StreamingArtistRequest,
    StreamingArtistsResponse, StreamingPlatform, StreamingQuality, StreamingSearchRequest,
    StreamingSearchResponse, StreamingSimilarRequest, StreamingTrack, StreamingTracksResponse,
};

use crate::settings::SettingsStore;

use clean::{normalize_match_text, similarity_score};
use futures_util::future::join_all;
use metadata::{metadata_budget_from_cover_bytes, EnrichmentCoordinator};
use music_local_store::Store;
use parking_lot::{Mutex, RwLock};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Semaphore;

const DEFAULT_META_BUDGET_BYTES: i64 = 512 * 1024 * 1024 / 10;
const ENRICH_CONCURRENCY: usize = 6;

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

    pub fn http_client(&self) -> reqwest::Client {
        self.client.read().clone()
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
            match req.platforms.as_ref() {
                Some(list) if list.is_empty() => {
                    return StreamingSearchResponse {
                        items: Vec::new(),
                        errors: Vec::new(),
                        has_more: false,
                        page,
                    };
                }
                Some(list) => list.clone(),
                None => StreamingPlatform::ALL.to_vec(),
            }
        } else if let Some(p) = StreamingPlatform::from_code(&req.platform) {
            vec![p]
        } else {
            StreamingPlatform::ALL.to_vec()
        };
        let preserve_native_order = targets.len() == 1 && targets[0] == StreamingPlatform::Bili;

        let auth_cookie = self.bili_auth.cookie_header();
        let (mut items, mut errors, mut has_more) = run_platform_search(
            &client,
            &targets,
            &query,
            page,
            limit,
            req.music_only,
            auth_cookie.as_deref(),
        )
        .await;

        let mut queries = vec![query.clone()];
        if targets.len() > 1 && page == 1 {
            score_tracks(&mut items, &queries);
            if let Some(alt_query) = pick_alternate_search_query(&query, &items) {
                let missed = find_missed_platforms(&targets, &items);
                if !missed.is_empty() {
                    let (extra_items, _extra_errors, extra_more) = run_platform_search(
                        &client,
                        &missed,
                        &alt_query,
                        page,
                        limit,
                        req.music_only,
                        auth_cookie.as_deref(),
                    )
                    .await;
                    has_more |= extra_more;
                    let mut seen: HashSet<(StreamingPlatform, String)> =
                        items.iter().map(|t| (t.platform, t.id.clone())).collect();
                    for track in extra_items {
                        if seen.insert((track.platform, track.id.clone())) {
                            items.push(track);
                        }
                    }
                    queries.push(alt_query);
                }
            }
            errors.retain(|e| !items.iter().any(|t| t.platform == e.platform));
        }

        score_tracks(&mut items, &queries);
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

    pub async fn similar_songs(&self, req: StreamingSimilarRequest) -> StreamingTracksResponse {
        let client = self.client.read().clone();
        let auth_cookie = self.bili_auth.cookie_header();
        discover::fetch_similar_songs(&client, req, auth_cookie.as_deref()).await
    }

    pub async fn artist_top_songs(&self, req: StreamingArtistRequest) -> StreamingTracksResponse {
        let client = self.client.read().clone();
        discover::fetch_artist_top_songs(&client, req).await
    }

    pub async fn related_artists(&self, req: StreamingArtistRequest) -> StreamingArtistsResponse {
        let client = self.client.read().clone();
        discover::fetch_related_artists(&client, req).await
    }

    pub async fn artist_detail(
        &self,
        req: StreamingArtistDetailRequest,
    ) -> StreamingArtistDetailResponse {
        let client = self.client.read().clone();
        let auth_cookie = self.bili_auth.cookie_header();
        discover::fetch_artist_detail(&client, req, auth_cookie.as_deref()).await
    }

    pub async fn artist_albums(
        &self,
        req: StreamingArtistAlbumsRequest,
    ) -> StreamingAlbumsResponse {
        let client = self.client.read().clone();
        discover::fetch_artist_albums(&client, req).await
    }

    pub async fn album_detail(
        &self,
        req: StreamingAlbumDetailRequest,
    ) -> StreamingAlbumDetailResponse {
        let client = self.client.read().clone();
        let auth_cookie = self.bili_auth.cookie_header();
        discover::fetch_album_detail(&client, req, auth_cookie.as_deref()).await
    }

    pub fn cached_genres_batch(
        &self,
        req: MetadataCachedGenresRequest,
    ) -> MetadataCachedGenresResponse {
        metadata::cached_genres_batch(&self.store, req)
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

    pub fn bilibili_auth_cookie(&self) -> Option<String> {
        self.bili_auth.cookie_header()
    }

    pub async fn enrich_metadata(&self, req: MetadataEnrichRequest) -> EnrichedMetadata {
        let client = self.client.read().clone();
        let budget = self.max_meta_bytes.load(Ordering::Acquire);
        self.coordinator
            .enrich(&client, &self.store, &self.enrich_gate, budget, req)
            .await
    }
}

async fn run_platform_search(
    client: &reqwest::Client,
    targets: &[StreamingPlatform],
    query: &str,
    page: u32,
    limit: u32,
    music_only: bool,
    auth_cookie: Option<&str>,
) -> (Vec<StreamingTrack>, Vec<PlatformError>, bool) {
    let futures = targets.iter().copied().map(|platform| {
        let c = client.clone();
        let q = query.to_string();
        let cookie = auth_cookie.map(str::to_string);
        async move {
            let res = match platform {
                StreamingPlatform::Wy => {
                    providers::netease::search_songs(&c, &q, page, limit).await
                }
                StreamingPlatform::Tx => providers::qq::search_songs(&c, &q, page, limit).await,
                StreamingPlatform::Kw => providers::kuwo::search_songs(&c, &q, page, limit).await,
                StreamingPlatform::Kg => providers::kugou::search_songs(&c, &q, page, limit).await,
                StreamingPlatform::Mg => providers::migu::search_songs(&c, &q, page, limit).await,
                StreamingPlatform::Bili => {
                    providers::bilibili::search_videos(
                        &c,
                        &q,
                        page,
                        limit,
                        music_only,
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
            Ok((tracks, more)) => {
                has_more |= more;
                items.extend(tracks);
            }
            Err(message) => errors.push(PlatformError { platform, message }),
        }
    }
    (items, errors, has_more)
}

pub(crate) fn score_track_against_queries(track: &StreamingTrack, queries: &[String]) -> f32 {
    let artists_joined = track.artists.join(" ");
    let mut best = 0.0_f32;
    for q in queries {
        let candidates = std::iter::once(track.clean_title.as_str())
            .chain(std::iter::once(track.title.as_str()))
            .chain(track.aliases.iter().map(String::as_str));
        for title in candidates {
            if title.is_empty() {
                continue;
            }
            let title_score = similarity_score(q, title);
            let full_score = if artists_joined.is_empty() {
                0.0
            } else {
                similarity_score(q, &format!("{artists_joined} {title}"))
            };
            best = best.max(title_score).max(full_score);
        }
    }
    best
}

fn score_tracks(items: &mut [StreamingTrack], queries: &[String]) {
    for track in items {
        track.score = Some(score_track_against_queries(track, queries));
    }
}

pub(crate) fn pick_alternate_search_query(query: &str, items: &[StreamingTrack]) -> Option<String> {
    let query_norm = normalize_match_text(query);
    let best = items
        .iter()
        .filter(|t| t.score.unwrap_or(0.0) >= 0.72)
        .max_by(|a, b| {
            a.score
                .unwrap_or(0.0)
                .partial_cmp(&b.score.unwrap_or(0.0))
                .unwrap_or(std::cmp::Ordering::Equal)
        })?;

    for candidate in
        std::iter::once(best.title.as_str()).chain(best.aliases.iter().map(String::as_str))
    {
        let trimmed = candidate.trim();
        let norm = normalize_match_text(trimmed);
        if !norm.is_empty() && norm != query_norm {
            return Some(trimmed.to_string());
        }
    }
    None
}

pub(crate) fn find_missed_platforms(
    targets: &[StreamingPlatform],
    items: &[StreamingTrack],
) -> Vec<StreamingPlatform> {
    let mut best_by_platform: HashMap<StreamingPlatform, f32> = HashMap::new();
    for track in items {
        let entry = best_by_platform.entry(track.platform).or_insert(0.0);
        *entry = entry.max(track.score.unwrap_or(0.0));
    }
    targets
        .iter()
        .copied()
        .filter(|p| best_by_platform.get(p).is_none_or(|&s| s < 0.45))
        .collect()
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
