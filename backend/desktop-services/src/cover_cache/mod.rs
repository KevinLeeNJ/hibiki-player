mod disk;
mod http;
mod memory;
mod priority;
pub mod route;

pub use disk::{
    decode_cache_record, encode_cache_record, normalize_image_content_type,
    sniff_image_content_type,
};
pub use http::should_bypass_proxy;
pub use priority::CoverPriority;
pub use route::{
    apply_proxy_config, higher_res_fallback_keys, send_routed, OriginRouter, ProxyConfig,
    RouteChoice, RoutePersistHook,
};

use crate::error::{ServiceError, ServiceResult};
use http::{
    is_immutable_cover_key, parse_upstream_response, revalidate_interval_ms, sanitize_auth_headers,
    send_cover_get, ConditionalHeaders, UpstreamOutcome,
};
use memory::MemoryLru;
use music_local_store::{CoverCacheRecord, CoverCacheStore};
use parking_lot::Mutex;
use priority::PriorityGate;
use reqwest::redirect::Policy;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::broadcast;

pub const DEFAULT_MAX_DISK_BYTES: usize = 512 * 1024 * 1024;
pub const MIN_MAX_DISK_BYTES: usize = 64 * 1024 * 1024;
pub const MAX_MAX_DISK_BYTES: usize = 10 * 1024 * 1024 * 1024;
const DEFAULT_MAX_MEMORY_BYTES: usize = 64 * 1024 * 1024;
const DEFAULT_MAX_MEMORY_ENTRIES: usize = 500;
const DEFAULT_PRUNE_INTERVAL_MS: u64 = 60_000;
const MAX_CONCURRENT_UPSTREAM_FETCHES: usize = 16;
const MAX_CONCURRENT_PER_ORIGIN: usize = 8;
const HIGH_RESERVED_PER_ORIGIN: usize = 2;
const MAX_CONCURRENT_LOW_PRIORITY_FETCHES: usize = 2;
const MAX_LOW_PER_ORIGIN: usize = 2;
const MAX_REDIRECTS: usize = 3;
const MAX_SINGLE_FILE_BYTES: usize = 16 * 1024 * 1024;
const CONNECT_TIMEOUT_SECS: u64 = 3;
const REQUEST_TIMEOUT_SECS: u64 = 10;
const NEGATIVE_CACHE_TTL_MS: i64 = 2 * 60 * 1000;
const TRANSIENT_NEGATIVE_CACHE_TTL_MS: i64 = 5 * 1000;
const ACCESS_TOUCH_INTERVAL_MS: i64 = 60_000;
const MAX_NEGATIVE_CACHE_ENTRIES: usize = 2000;
const CACHE_DB_FILENAME: &str = "hibiki-cache.sqlite";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CachedCoverEntry {
    pub bytes: Vec<u8>,
    pub content_type: String,
}

#[derive(Clone, Debug)]
pub struct CoverArtCacheOptions {
    pub cache_dir: PathBuf,
    pub db_path: Option<PathBuf>,
    pub ignore_ssl: bool,
    pub max_disk_bytes: usize,
    pub max_memory_bytes: usize,
    pub max_memory_entries: usize,
    pub prune_interval_ms: u64,
    pub proxy: ProxyConfig,
    pub origin_routes: HashMap<String, RouteChoice>,
}

impl CoverArtCacheOptions {
    pub fn new(cache_dir: PathBuf, ignore_ssl: bool) -> Self {
        Self {
            cache_dir,
            db_path: None,
            ignore_ssl,
            max_disk_bytes: DEFAULT_MAX_DISK_BYTES,
            max_memory_bytes: DEFAULT_MAX_MEMORY_BYTES,
            max_memory_entries: DEFAULT_MAX_MEMORY_ENTRIES,
            prune_interval_ms: DEFAULT_PRUNE_INTERVAL_MS,
            proxy: ProxyConfig::default(),
            origin_routes: HashMap::new(),
        }
    }

    pub fn resolved_db_path(&self) -> PathBuf {
        self.db_path
            .clone()
            .unwrap_or_else(|| self.cache_dir.join(CACHE_DB_FILENAME))
    }
}

type InFlightResult = Result<CachedCoverEntry, (u16, String)>;

pub struct CoverArtCache {
    options: CoverArtCacheOptions,
    db: Arc<Mutex<CoverCacheStore>>,
    read_db: Arc<Mutex<CoverCacheStore>>,
    max_disk_bytes: Arc<AtomicUsize>,
    proxy_enabled: bool,
    client: reqwest::Client,
    direct_client: reqwest::Client,
    router: Arc<OriginRouter>,
    fetch_gate: Arc<PriorityGate>,
    memory: Arc<Mutex<MemoryLru>>,
    negative_cache: Mutex<HashMap<String, (u16, String, i64)>>,
    in_flight: Mutex<HashMap<String, broadcast::Sender<InFlightResult>>>,
    revalidating: Arc<Mutex<HashSet<String>>>,
    last_prune_ms: Arc<AtomicI64>,
    pruning: Arc<AtomicBool>,
}

impl CoverArtCache {
    pub fn new(options: CoverArtCacheOptions) -> ServiceResult<Self> {
        let db_path = options.resolved_db_path();
        let store =
            CoverCacheStore::open(&db_path).map_err(|e| ServiceError::Storage(e.to_string()))?;
        let read_store = CoverCacheStore::open_readonly(&db_path)
            .map_err(|e| ServiceError::Storage(e.to_string()))?;
        let direct_client = build_http_client(options.ignore_ssl, &ProxyConfig::default())?;
        let client = if options.proxy.enabled {
            build_http_client(options.ignore_ssl, &options.proxy)?
        } else {
            direct_client.clone()
        };
        let router = Arc::new(OriginRouter::new(options.origin_routes.clone()));
        let proxy_enabled = options.proxy.enabled;
        let max_disk_bytes = Arc::new(AtomicUsize::new(options.max_disk_bytes));
        Ok(Self {
            options,
            db: Arc::new(Mutex::new(store)),
            read_db: Arc::new(Mutex::new(read_store)),
            max_disk_bytes,
            proxy_enabled,
            client,
            direct_client,
            router,
            fetch_gate: PriorityGate::new(
                MAX_CONCURRENT_UPSTREAM_FETCHES,
                MAX_CONCURRENT_PER_ORIGIN,
                HIGH_RESERVED_PER_ORIGIN,
                MAX_CONCURRENT_LOW_PRIORITY_FETCHES,
                MAX_LOW_PER_ORIGIN,
            ),
            memory: Arc::new(Mutex::new(MemoryLru::default())),
            negative_cache: Mutex::new(HashMap::new()),
            in_flight: Mutex::new(HashMap::new()),
            revalidating: Arc::new(Mutex::new(HashSet::new())),
            last_prune_ms: Arc::new(AtomicI64::new(0)),
            pruning: Arc::new(AtomicBool::new(false)),
        })
    }

    pub fn set_route_persist_hook(&self, hook: Option<RoutePersistHook>) {
        self.router.set_persist_hook(hook);
    }

    pub fn router(&self) -> Arc<OriginRouter> {
        Arc::clone(&self.router)
    }

    pub fn clear_memory(&self) {
        self.memory.lock().clear();
        self.negative_cache.lock().clear();
    }

    pub fn max_disk_bytes(&self) -> usize {
        self.max_disk_bytes.load(Ordering::Acquire)
    }

    pub fn set_max_disk_bytes(&self, max_bytes: usize) -> usize {
        let clamped = max_bytes.clamp(MIN_MAX_DISK_BYTES, MAX_MAX_DISK_BYTES);
        self.max_disk_bytes.store(clamped, Ordering::Release);
        let db = self.db.clone();
        let pruning = self.pruning.clone();
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            if !pruning.swap(true, Ordering::AcqRel) {
                handle.spawn(async move {
                    let _ = tokio::task::spawn_blocking(move || {
                        let _ = db.lock().prune(clamped as u64);
                    })
                    .await;
                    pruning.store(false, Ordering::Release);
                });
            }
        }
        clamped
    }

    pub async fn disk_stats(&self) -> (u64, usize) {
        let db = self.db.clone();
        tokio::task::spawn_blocking(move || db.lock().stats().unwrap_or((0, 0)))
            .await
            .unwrap_or((0, 0))
    }

    pub async fn clear(&self) -> ServiceResult<()> {
        self.clear_memory();
        let db = self.db.clone();
        tokio::task::spawn_blocking(move || {
            db.lock()
                .clear()
                .map_err(|e| ServiceError::Storage(e.to_string()))
        })
        .await
        .map_err(|e| ServiceError::Other(e.to_string()))??;
        cleanup_legacy_cache_files(&self.options.cache_dir).await;
        Ok(())
    }

    pub async fn delete_by_prefixes(&self, prefixes: Vec<String>) -> usize {
        let clean: Vec<String> = prefixes
            .into_iter()
            .filter(|p| !p.trim().is_empty())
            .collect();
        if clean.is_empty() {
            return 0;
        }
        self.memory.lock().remove_by_prefixes(&clean);
        self.negative_cache
            .lock()
            .retain(|k, _| !clean.iter().any(|p| k.starts_with(p)));
        let db = self.db.clone();
        tokio::task::spawn_blocking(move || db.lock().delete_by_key_prefixes(&clean).unwrap_or(0))
            .await
            .unwrap_or(0)
    }

    pub async fn get_cover(
        &self,
        cache_key: &str,
        target_url: &str,
    ) -> ServiceResult<CachedCoverEntry> {
        self.get_cover_with_headers(cache_key, target_url, CoverPriority::Normal, None)
            .await
    }

    pub async fn get_cover_with_priority(
        &self,
        cache_key: &str,
        target_url: &str,
        priority: CoverPriority,
    ) -> ServiceResult<CachedCoverEntry> {
        self.get_cover_with_headers(cache_key, target_url, priority, None)
            .await
    }

    pub async fn get_cover_with_headers(
        &self,
        cache_key: &str,
        target_url: &str,
        priority: CoverPriority,
        headers: Option<&HashMap<String, String>>,
    ) -> ServiceResult<CachedCoverEntry> {
        if let Some(hit) = self.memory.lock().get(cache_key) {
            return Ok(hit);
        }
        let fallback_keys = higher_res_fallback_keys(cache_key);
        if !fallback_keys.is_empty() {
            let mut mem = self.memory.lock();
            for alt_key in &fallback_keys {
                if let Some(hit) = mem.get(alt_key) {
                    return Ok(hit);
                }
            }
        }
        let now = disk::now_millis();
        if let Some((status, message)) = self.get_negative(cache_key, now) {
            return Err(ServiceError::UpstreamStatus { status, message });
        }
        if let Some(record) = self.read_db_entry(cache_key, now).await {
            let entry = CachedCoverEntry {
                bytes: record.data,
                content_type: record.content_type,
            };
            self.insert_memory(cache_key, entry.clone());
            self.maybe_spawn_revalidation(
                cache_key,
                target_url,
                headers,
                record.checked_at,
                record.etag,
                record.last_modified,
                now,
            );
            return Ok(entry);
        }
        for alt_key in &fallback_keys {
            if let Some(record) = self.read_db_entry(alt_key, now).await {
                let entry = CachedCoverEntry {
                    bytes: record.data,
                    content_type: record.content_type,
                };
                self.insert_memory(alt_key, entry.clone());
                return Ok(entry);
            }
        }
        let maybe_rx = {
            let mut map = self.in_flight.lock();
            if let Some(tx) = map.get(cache_key) {
                Some(tx.subscribe())
            } else {
                let (tx, _) = broadcast::channel(1);
                map.insert(cache_key.to_string(), tx);
                None
            }
        };
        if let Some(mut rx) = maybe_rx {
            return match rx.recv().await {
                Ok(Ok(entry)) => Ok(entry),
                Ok(Err((status, msg))) => Err(ServiceError::UpstreamStatus {
                    status,
                    message: msg,
                }),
                Err(_) => Err(ServiceError::Other("Cover fetch cancelled".into())),
            };
        }

        let auth_headers = sanitize_auth_headers(headers);
        let outcome = self
            .fetch_upstream(target_url, priority, &auth_headers, None)
            .await;
        let result = match outcome {
            Ok(UpstreamOutcome::Ok {
                entry,
                etag,
                last_modified,
            }) => {
                self.negative_cache.lock().remove(cache_key);
                self.insert_memory(cache_key, entry.clone());
                self.persist_entry(
                    cache_key.to_string(),
                    entry.clone(),
                    etag,
                    last_modified,
                    now,
                )
                .await;
                Ok(entry)
            }
            Ok(UpstreamOutcome::NotModified { .. }) => Err(ServiceError::UpstreamStatus {
                status: 304,
                message: "Unexpected 304 on cache miss".into(),
            }),
            Err(err) => {
                if let ServiceError::UpstreamStatus { status, message } = &err {
                    let ttl_ms = match status {
                        404 | 410 => Some(NEGATIVE_CACHE_TTL_MS),
                        502 | 504 => Some(TRANSIENT_NEGATIVE_CACHE_TTL_MS),
                        _ => None,
                    };
                    if let Some(ttl) = ttl_ms {
                        self.put_negative(cache_key, *status, message, now, ttl);
                    }
                }
                Err(err)
            }
        };
        let broadcast_val = match &result {
            Ok(entry) => Ok(entry.clone()),
            Err(ServiceError::UpstreamStatus { status, message }) => {
                Err((*status, message.clone()))
            }
            Err(other) => Err((502, other.to_string())),
        };
        if let Some(tx) = self.in_flight.lock().remove(cache_key) {
            let _ = tx.send(broadcast_val);
        }
        result
    }

    fn get_negative(&self, cache_key: &str, now_ms: i64) -> Option<(u16, String)> {
        let mut guard = self.negative_cache.lock();
        let entry = guard.get(cache_key)?;
        if entry.2 > now_ms {
            Some((entry.0, entry.1.clone()))
        } else {
            guard.remove(cache_key);
            None
        }
    }

    fn put_negative(&self, cache_key: &str, status: u16, message: &str, now_ms: i64, ttl_ms: i64) {
        let mut guard = self.negative_cache.lock();
        if guard.len() >= MAX_NEGATIVE_CACHE_ENTRIES {
            guard.retain(|_, v| v.2 > now_ms);
            if guard.len() >= MAX_NEGATIVE_CACHE_ENTRIES {
                if let Some(oldest_key) = guard
                    .iter()
                    .min_by_key(|(_, v)| v.2)
                    .map(|(k, _)| k.clone())
                {
                    guard.remove(&oldest_key);
                }
            }
        }
        guard.insert(
            cache_key.to_string(),
            (status, message.to_string(), now_ms + ttl_ms),
        );
    }

    fn insert_memory(&self, cache_key: &str, entry: CachedCoverEntry) {
        self.memory.lock().insert(
            cache_key.to_string(),
            entry,
            self.options.max_memory_entries,
            self.options.max_memory_bytes,
        );
    }

    async fn read_db_entry(&self, cache_key: &str, now_ms: i64) -> Option<CoverCacheRecord> {
        let read_db = self.read_db.clone();
        let key = cache_key.to_string();
        let record =
            tokio::task::spawn_blocking(move || read_db.lock().get_readonly(&key).ok().flatten())
                .await
                .ok()
                .flatten()?;
        if now_ms.saturating_sub(record.accessed_at) > ACCESS_TOUCH_INTERVAL_MS {
            let write_db = self.db.clone();
            let touch_key = cache_key.to_string();
            tokio::spawn(async move {
                let _ = tokio::task::spawn_blocking(move || {
                    let _ = write_db.lock().touch_accessed(&touch_key, now_ms);
                })
                .await;
            });
        }
        Some(record)
    }

    async fn persist_entry(
        &self,
        cache_key: String,
        entry: CachedCoverEntry,
        etag: Option<String>,
        last_modified: Option<String>,
        now_ms: i64,
    ) {
        if entry.bytes.len() > MAX_SINGLE_FILE_BYTES {
            return;
        }
        let db = self.db.clone();
        let max_disk_bytes = self.max_disk_bytes.load(Ordering::Acquire);
        let prune_interval_ms = self.options.prune_interval_ms as i64;
        let last_prune_ms = self.last_prune_ms.clone();
        let pruning = self.pruning.clone();
        let record = CoverCacheRecord {
            cache_key,
            content_type: entry.content_type,
            data: entry.bytes,
            etag,
            last_modified,
            fetched_at: now_ms,
            accessed_at: now_ms,
            checked_at: now_ms,
        };
        let should_prune = prune_interval_ms == 0
            || now_ms.saturating_sub(last_prune_ms.load(Ordering::Relaxed)) >= prune_interval_ms;

        if prune_interval_ms == 0 {
            let _ = tokio::task::spawn_blocking(move || {
                let mut guard = db.lock();
                if guard.put(&record).is_ok() {
                    let _ = guard.prune(max_disk_bytes as u64);
                }
            })
            .await;
            return;
        }

        tokio::spawn(async move {
            let _ = tokio::task::spawn_blocking(move || {
                let mut guard = db.lock();
                if guard.put(&record).is_ok()
                    && should_prune
                    && !pruning.swap(true, Ordering::AcqRel)
                {
                    last_prune_ms.store(now_ms, Ordering::Relaxed);
                    let _ = guard.prune(max_disk_bytes as u64);
                    pruning.store(false, Ordering::Release);
                }
            })
            .await;
        });
    }

    #[allow(clippy::too_many_arguments)]
    fn maybe_spawn_revalidation(
        &self,
        cache_key: &str,
        target_url: &str,
        headers: Option<&HashMap<String, String>>,
        checked_at: i64,
        etag: Option<String>,
        last_modified: Option<String>,
        now_ms: i64,
    ) {
        if is_immutable_cover_key(cache_key, target_url) {
            return;
        }
        if etag.is_none() && last_modified.is_none() {
            return;
        }
        if now_ms.saturating_sub(checked_at) < revalidate_interval_ms(target_url) {
            return;
        }
        if !self.revalidating.lock().insert(cache_key.to_string()) {
            return;
        }
        let db = self.db.clone();
        let memory = self.memory.clone();
        let revalidating = self.revalidating.clone();
        let client = self.client.clone();
        let direct_client = self.direct_client.clone();
        let router = self.router.clone();
        let proxy_enabled = self.proxy_enabled;
        let fetch_gate = self.fetch_gate.clone();
        let key = cache_key.to_string();
        let url = target_url.to_string();
        let auth_headers = sanitize_auth_headers(headers);
        let max_mem_entries = self.options.max_memory_entries;
        let max_mem_bytes = self.options.max_memory_bytes;

        tokio::spawn(async move {
            let outcome = fetch_with_clients(
                &client,
                &direct_client,
                &router,
                proxy_enabled,
                &fetch_gate,
                &url,
                CoverPriority::Low,
                &auth_headers,
                Some(ConditionalHeaders {
                    etag: etag.as_deref(),
                    last_modified: last_modified.as_deref(),
                }),
            )
            .await;
            let checked = disk::now_millis();
            match outcome {
                Ok(UpstreamOutcome::NotModified {
                    etag: next_etag,
                    last_modified: next_lm,
                }) => {
                    let k = key.clone();
                    let db_c = db.clone();
                    let _ = tokio::task::spawn_blocking(move || {
                        let _ = db_c.lock().touch_checked(
                            &k,
                            checked,
                            next_etag.as_deref(),
                            next_lm.as_deref(),
                        );
                    })
                    .await;
                }
                Ok(UpstreamOutcome::Ok {
                    entry,
                    etag: next_etag,
                    last_modified: next_lm,
                }) => {
                    memory.lock().insert(
                        key.clone(),
                        entry.clone(),
                        max_mem_entries,
                        max_mem_bytes,
                    );
                    let record = CoverCacheRecord {
                        cache_key: key.clone(),
                        content_type: entry.content_type,
                        data: entry.bytes,
                        etag: next_etag,
                        last_modified: next_lm,
                        fetched_at: checked,
                        accessed_at: checked,
                        checked_at: checked,
                    };
                    let _ = tokio::task::spawn_blocking(move || {
                        let _ = db.lock().put(&record);
                    })
                    .await;
                }
                Err(_) => {}
            }
            revalidating.lock().remove(&key);
        });
    }

    fn origin_key(target_url: &str) -> Option<String> {
        let parsed = url::Url::parse(target_url).ok()?;
        Some(parsed.origin().ascii_serialization())
    }

    #[cfg(test)]
    fn prefers_direct(&self, origin: Option<&str>) -> bool {
        origin.is_some_and(|key| self.router.preferred(key) == Some(RouteChoice::Direct))
    }

    #[cfg(test)]
    fn remember_direct(&self, origin: Option<&str>) {
        if let Some(key) = origin {
            self.router.remember(key, RouteChoice::Direct);
        }
    }

    #[cfg(test)]
    fn forget_direct(&self, origin: Option<&str>) {
        if let Some(key) = origin {
            self.router.forget(key);
        }
    }

    async fn fetch_upstream(
        &self,
        target_url: &str,
        priority: CoverPriority,
        auth_headers: &[(String, String)],
        cond: Option<ConditionalHeaders<'_>>,
    ) -> ServiceResult<UpstreamOutcome> {
        fetch_with_clients(
            &self.client,
            &self.direct_client,
            &self.router,
            self.proxy_enabled,
            &self.fetch_gate,
            target_url,
            priority,
            auth_headers,
            cond,
        )
        .await
    }
}

#[allow(clippy::too_many_arguments)]
async fn fetch_with_clients(
    client: &reqwest::Client,
    direct_client: &reqwest::Client,
    router: &OriginRouter,
    proxy_enabled: bool,
    fetch_gate: &Arc<PriorityGate>,
    target_url: &str,
    priority: CoverPriority,
    auth_headers: &[(String, String)],
    cond: Option<ConditionalHeaders<'_>>,
) -> ServiceResult<UpstreamOutcome> {
    let origin = CoverArtCache::origin_key(target_url);
    let _permit = fetch_gate
        .acquire(priority, origin.as_deref().unwrap_or(""))
        .await;
    let bypass_proxy = should_bypass_proxy(target_url);
    let response = send_routed(
        router,
        origin.as_deref(),
        proxy_enabled,
        bypass_proxy,
        true,
        |choice| {
            let chosen = match choice {
                RouteChoice::Direct => direct_client,
                RouteChoice::Proxy => client,
            };
            let req_cond = cond.as_ref().map(|c| ConditionalHeaders {
                etag: c.etag,
                last_modified: c.last_modified,
            });
            send_cover_get(chosen, target_url, auth_headers, req_cond)
        },
    )
    .await
    .map_err(|e| {
        let status = if e.is_timeout() { 504 } else { 502 };
        ServiceError::UpstreamStatus {
            status,
            message: e.to_string(),
        }
    })?;
    parse_upstream_response(target_url, response).await
}

fn build_http_client(ignore_ssl: bool, proxy: &ProxyConfig) -> ServiceResult<reqwest::Client> {
    let builder = reqwest::Client::builder()
        .danger_accept_invalid_certs(ignore_ssl)
        .redirect(Policy::limited(MAX_REDIRECTS))
        .connect_timeout(Duration::from_secs(CONNECT_TIMEOUT_SECS))
        .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS))
        .pool_max_idle_per_host(MAX_CONCURRENT_PER_ORIGIN)
        .tcp_nodelay(true);
    let builder = apply_proxy_config(builder, proxy).map_err(ServiceError::InvalidRequest)?;
    builder
        .build()
        .map_err(|e| ServiceError::Http(e.to_string()))
}

async fn cleanup_legacy_cache_files(dir: &PathBuf) {
    let Ok(mut rd) = tokio::fs::read_dir(dir).await else {
        return;
    };
    while let Ok(Some(entry)) = rd.next_entry().await {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) == Some("cache") {
            let _ = tokio::fs::remove_file(path).await;
        }
    }
}

#[cfg(test)]
mod tests;
