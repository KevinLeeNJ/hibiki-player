mod disk;
mod memory;
mod priority;

pub use disk::{
    decode_cache_record, encode_cache_record, normalize_image_content_type,
    sniff_image_content_type,
};
pub use priority::CoverPriority;

use crate::error::{ServiceError, ServiceResult};
use memory::MemoryLru;
use parking_lot::{Mutex, RwLock};
use priority::PriorityGate;
use reqwest::redirect::Policy;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::net::IpAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::broadcast;

const DEFAULT_MAX_DISK_BYTES: usize = 512 * 1024 * 1024;
const DEFAULT_MAX_MEMORY_BYTES: usize = 64 * 1024 * 1024;
const DEFAULT_MAX_MEMORY_ENTRIES: usize = 500;
const DEFAULT_PRUNE_INTERVAL_MS: u64 = 60_000;
const MAX_CONCURRENT_UPSTREAM_FETCHES: usize = 12;
const MAX_CONCURRENT_LOW_PRIORITY_FETCHES: usize = 4;
const MAX_REDIRECTS: usize = 3;
const MAX_SINGLE_FILE_BYTES: usize = 16 * 1024 * 1024;
const CONNECT_TIMEOUT_SECS: u64 = 4;
const REQUEST_TIMEOUT_SECS: u64 = 15;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CachedCoverEntry {
    pub bytes: Vec<u8>,
    pub content_type: String,
}

#[derive(Clone, Debug)]
pub struct CoverArtCacheOptions {
    pub cache_dir: PathBuf,
    pub ignore_ssl: bool,
    pub max_disk_bytes: usize,
    pub max_memory_bytes: usize,
    pub max_memory_entries: usize,
    pub prune_interval_ms: u64,
}

impl CoverArtCacheOptions {
    pub fn new(cache_dir: PathBuf, ignore_ssl: bool) -> Self {
        Self {
            cache_dir,
            ignore_ssl,
            max_disk_bytes: DEFAULT_MAX_DISK_BYTES,
            max_memory_bytes: DEFAULT_MAX_MEMORY_BYTES,
            max_memory_entries: DEFAULT_MAX_MEMORY_ENTRIES,
            prune_interval_ms: DEFAULT_PRUNE_INTERVAL_MS,
        }
    }
}

type InFlightResult = Result<CachedCoverEntry, (u16, String)>;

pub struct CoverArtCache {
    options: CoverArtCacheOptions,
    client: reqwest::Client,
    direct_client: reqwest::Client,
    direct_origins: RwLock<HashSet<String>>,
    fetch_gate: Arc<PriorityGate>,
    memory: Mutex<MemoryLru>,
    in_flight: Mutex<HashMap<String, broadcast::Sender<InFlightResult>>>,
    dir_ensured: Arc<AtomicBool>,
    last_prune_ms: Arc<AtomicU64>,
    pruning: Arc<AtomicBool>,
}

impl CoverArtCache {
    pub fn new(options: CoverArtCacheOptions) -> ServiceResult<Self> {
        let client = reqwest::Client::builder()
            .danger_accept_invalid_certs(options.ignore_ssl)
            .redirect(Policy::limited(MAX_REDIRECTS))
            .connect_timeout(Duration::from_secs(CONNECT_TIMEOUT_SECS))
            .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS))
            .pool_max_idle_per_host(MAX_CONCURRENT_UPSTREAM_FETCHES)
            .tcp_nodelay(true)
            .build()
            .map_err(|e| ServiceError::Http(e.to_string()))?;
        let direct_client = reqwest::Client::builder()
            .danger_accept_invalid_certs(options.ignore_ssl)
            .no_proxy()
            .redirect(Policy::limited(MAX_REDIRECTS))
            .connect_timeout(Duration::from_secs(CONNECT_TIMEOUT_SECS))
            .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS))
            .pool_max_idle_per_host(MAX_CONCURRENT_UPSTREAM_FETCHES)
            .tcp_nodelay(true)
            .build()
            .map_err(|e| ServiceError::Http(e.to_string()))?;
        Ok(Self {
            options,
            client,
            direct_client,
            direct_origins: RwLock::new(HashSet::new()),
            fetch_gate: PriorityGate::new(
                MAX_CONCURRENT_UPSTREAM_FETCHES,
                MAX_CONCURRENT_LOW_PRIORITY_FETCHES,
            ),
            memory: Mutex::new(MemoryLru::default()),
            in_flight: Mutex::new(HashMap::new()),
            dir_ensured: Arc::new(AtomicBool::new(false)),
            last_prune_ms: Arc::new(AtomicU64::new(0)),
            pruning: Arc::new(AtomicBool::new(false)),
        })
    }

    pub fn clear_memory(&self) {
        self.memory.lock().clear();
    }

    pub async fn clear(&self) -> ServiceResult<()> {
        self.clear_memory();
        self.dir_ensured.store(false, Ordering::Relaxed);
        match tokio::fs::remove_dir_all(&self.options.cache_dir).await {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(ServiceError::Io(e)),
        }
    }

    pub async fn get_cover(
        &self,
        cache_key: &str,
        target_url: &str,
    ) -> ServiceResult<CachedCoverEntry> {
        self.get_cover_with_priority(cache_key, target_url, CoverPriority::Normal)
            .await
    }

    pub async fn get_cover_with_priority(
        &self,
        cache_key: &str,
        target_url: &str,
        priority: CoverPriority,
    ) -> ServiceResult<CachedCoverEntry> {
        if let Some(hit) = self.memory.lock().get(cache_key) {
            return Ok(hit);
        }
        if let Some(hit) = self.read_disk_entry(cache_key).await {
            self.insert_memory(cache_key, hit.clone());
            return Ok(hit);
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

        let outcome = self.fetch_upstream(target_url, priority).await;
        let broadcast_val = match &outcome {
            Ok(entry) => {
                self.insert_memory(cache_key, entry.clone());
                self.spawn_disk_persist(cache_key.to_string(), entry.clone());
                Ok(entry.clone())
            }
            Err(ServiceError::UpstreamStatus { status, message }) => {
                Err((*status, message.clone()))
            }
            Err(other) => Err((502, other.to_string())),
        };
        if let Some(tx) = self.in_flight.lock().remove(cache_key) {
            let _ = tx.send(broadcast_val);
        }
        outcome
    }

    fn insert_memory(&self, cache_key: &str, entry: CachedCoverEntry) {
        self.memory.lock().insert(
            cache_key.to_string(),
            entry,
            self.options.max_memory_entries,
            self.options.max_memory_bytes,
        );
    }

    pub fn disk_path_for_key(&self, cache_key: &str) -> PathBuf {
        let digest = Sha256::digest(cache_key.as_bytes());
        self.options
            .cache_dir
            .join(format!("{}.cache", hex::encode(digest)))
    }

    fn spawn_disk_persist(&self, cache_key: String, entry: CachedCoverEntry) {
        if entry.bytes.len() > MAX_SINGLE_FILE_BYTES {
            return;
        }
        let target = self.disk_path_for_key(&cache_key);
        let cache_dir = self.options.cache_dir.clone();
        let max_disk_bytes = self.options.max_disk_bytes;
        let prune_interval_ms = self.options.prune_interval_ms;
        let dir_ensured = self.dir_ensured.clone();
        let last_prune_ms = self.last_prune_ms.clone();
        let pruning = self.pruning.clone();

        tokio::spawn(async move {
            let Ok(record) = encode_cache_record(&entry) else {
                return;
            };
            if !dir_ensured.load(Ordering::Relaxed) {
                if tokio::fs::create_dir_all(&cache_dir).await.is_err() {
                    return;
                }
                dir_ensured.store(true, Ordering::Relaxed);
            }
            let nonce = disk::now_nanos();
            let tmp = target.with_extension(format!("{}.{}.tmp", std::process::id(), nonce));
            if tokio::fs::write(&tmp, record).await.is_ok() {
                let _ = tokio::fs::rename(&tmp, &target).await;
                let now = disk::now_millis();
                if now.saturating_sub(last_prune_ms.load(Ordering::Relaxed)) >= prune_interval_ms
                    && !pruning.swap(true, Ordering::AcqRel)
                {
                    last_prune_ms.store(now, Ordering::Relaxed);
                    let _ = disk::prune_disk_dir(&cache_dir, max_disk_bytes).await;
                    pruning.store(false, Ordering::Release);
                }
            } else {
                let _ = tokio::fs::remove_file(&tmp).await;
            }
        });
    }

    async fn read_disk_entry(&self, cache_key: &str) -> Option<CachedCoverEntry> {
        let raw = tokio::fs::read(self.disk_path_for_key(cache_key))
            .await
            .ok()?;
        decode_cache_record(&raw)
    }

    fn origin_key(target_url: &str) -> Option<String> {
        let parsed = url::Url::parse(target_url).ok()?;
        Some(parsed.origin().ascii_serialization())
    }

    fn prefers_direct(&self, origin: Option<&str>) -> bool {
        origin.is_some_and(|key| self.direct_origins.read().contains(key))
    }

    fn remember_direct(&self, origin: Option<&str>) {
        if let Some(key) = origin {
            self.direct_origins.write().insert(key.to_string());
        }
    }

    fn forget_direct(&self, origin: Option<&str>) {
        if let Some(key) = origin {
            self.direct_origins.write().remove(key);
        }
    }

    async fn fetch_upstream(
        &self,
        target_url: &str,
        priority: CoverPriority,
    ) -> ServiceResult<CachedCoverEntry> {
        let _permit = self.fetch_gate.acquire(priority).await;
        let bypass_proxy = should_bypass_proxy(target_url);
        let origin = Self::origin_key(target_url);
        let response = if bypass_proxy {
            send_cover_get(&self.direct_client, target_url).await
        } else if self.prefers_direct(origin.as_deref()) {
            match send_cover_get(&self.direct_client, target_url).await {
                Ok(resp) => Ok(resp),
                Err(direct_err) => {
                    self.forget_direct(origin.as_deref());
                    send_cover_get(&self.client, target_url)
                        .await
                        .or(Err(direct_err))
                }
            }
        } else {
            match send_cover_get(&self.client, target_url).await {
                Ok(resp) => Ok(resp),
                Err(proxy_err) => match send_cover_get(&self.direct_client, target_url).await {
                    Ok(resp) => {
                        self.remember_direct(origin.as_deref());
                        Ok(resp)
                    }
                    Err(_) => Err(proxy_err),
                },
            }
        }
        .map_err(|e| {
            let status = if e.is_timeout() { 504 } else { 502 };
            ServiceError::UpstreamStatus {
                status,
                message: e.to_string(),
            }
        })?;
        let status = response.status().as_u16();
        if status != 200 {
            return Err(ServiceError::UpstreamStatus {
                status,
                message: format!("Upstream status {status}"),
            });
        }
        let header_ct = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .and_then(normalize_image_content_type);
        if response
            .content_length()
            .is_some_and(|len| len as usize > MAX_SINGLE_FILE_BYTES)
        {
            return Err(ServiceError::UpstreamStatus {
                status: 502,
                message: "Cover art exceeds size limit".into(),
            });
        }
        let body = response
            .bytes()
            .await
            .map_err(|e| ServiceError::UpstreamStatus {
                status: 502,
                message: e.to_string(),
            })?;
        if body.len() > MAX_SINGLE_FILE_BYTES {
            return Err(ServiceError::UpstreamStatus {
                status: 502,
                message: "Cover art exceeds size limit".into(),
            });
        }
        let Some(content_type) =
            header_ct.or_else(|| sniff_image_content_type(&body).map(str::to_string))
        else {
            return Err(ServiceError::UpstreamStatus {
                status: 502,
                message: "Upstream response is not an image".into(),
            });
        };
        Ok(CachedCoverEntry {
            bytes: body.to_vec(),
            content_type,
        })
    }
}

async fn send_cover_get(
    client: &reqwest::Client,
    target_url: &str,
) -> Result<reqwest::Response, reqwest::Error> {
    client
        .get(target_url)
        .header(
            reqwest::header::ACCEPT,
            "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8",
        )
        .send()
        .await
}

pub fn should_bypass_proxy(target_url: &str) -> bool {
    let Ok(parsed) = url::Url::parse(target_url) else {
        return false;
    };
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let stripped = host.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = stripped.parse::<IpAddr>() {
        return match ip {
            IpAddr::V4(v4) => {
                let o = v4.octets();
                v4.is_loopback()
                    || v4.is_private()
                    || v4.is_link_local()
                    || (o[0] == 100 && (o[1] & 0b1100_0000) == 64)
            }
            IpAddr::V6(v6) => {
                v6.is_loopback()
                    || (v6.segments()[0] & 0xfe00) == 0xfc00
                    || (v6.segments()[0] & 0xffc0) == 0xfe80
            }
        };
    }
    let lower = stripped.to_ascii_lowercase();
    lower == "localhost"
        || !lower.contains('.')
        || lower.ends_with(".local")
        || lower.ends_with(".localhost")
        || lower.ends_with(".lan")
        || lower.ends_with(".internal")
        || lower.ends_with(".home")
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{routing::get, Router};
    use std::sync::atomic::AtomicUsize;
    use std::sync::Arc;

    #[test]
    fn binary_record_roundtrip_matches_hbc1_format() {
        let entry = CachedCoverEntry {
            bytes: vec![137, 80, 78, 71],
            content_type: "image/png".into(),
        };
        let encoded = encode_cache_record(&entry).unwrap();
        assert_eq!(&encoded[0..4], b"HBC1");
        assert_eq!(encoded[4], 9);
        assert_eq!(&encoded[5..14], b"image/png");
        assert_eq!(decode_cache_record(&encoded), Some(entry));
        assert!(decode_cache_record(b"BAD!").is_none());
    }

    #[tokio::test]
    async fn deduplicates_inflight_and_persists_to_disk() {
        let dir = tempfile::tempdir().unwrap();
        let hits = Arc::new(AtomicUsize::new(0));
        let hits_clone = hits.clone();
        let app = Router::new().route(
            "/cover",
            get(move || {
                let hits = hits_clone.clone();
                async move {
                    hits.fetch_add(1, Ordering::SeqCst);
                    tokio::time::sleep(Duration::from_millis(25)).await;
                    (
                        [("content-type", "image/png; charset=binary")],
                        vec![1u8, 2, 3, 4],
                    )
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let cache = Arc::new(
            CoverArtCache::new(CoverArtCacheOptions::new(dir.path().to_path_buf(), false)).unwrap(),
        );
        let url = format!("http://{addr}/cover");
        let (a, b) = tokio::join!(cache.get_cover("k1", &url), cache.get_cover("k1", &url));
        assert_eq!(a.unwrap().bytes, vec![1, 2, 3, 4]);
        assert_eq!(b.unwrap().content_type, "image/png");
        assert_eq!(hits.load(Ordering::SeqCst), 1);

        // Wait briefly for detached background disk persistence to flush.
        tokio::time::sleep(Duration::from_millis(40)).await;

        let cache2 =
            CoverArtCache::new(CoverArtCacheOptions::new(dir.path().to_path_buf(), false)).unwrap();
        let c = cache2.get_cover("k1", &url).await.unwrap();
        assert_eq!(c.bytes, vec![1, 2, 3, 4]);
        assert_eq!(hits.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn bypasses_proxy_for_private_and_local_hosts_only() {
        assert!(should_bypass_proxy(
            "http://192.168.1.50:4533/rest/getCoverArt"
        ));
        assert!(should_bypass_proxy("http://10.0.0.5:4533/rest/getCoverArt"));
        assert!(should_bypass_proxy(
            "http://172.16.0.10:4533/rest/getCoverArt"
        ));
        assert!(should_bypass_proxy(
            "http://100.88.1.2:4533/rest/getCoverArt"
        ));
        assert!(should_bypass_proxy(
            "http://nas.local:4533/rest/getCoverArt"
        ));
        assert!(should_bypass_proxy(
            "http://navidrome:4533/rest/getCoverArt"
        ));
        assert!(!should_bypass_proxy(
            "https://music.example.com/rest/getCoverArt"
        ));
    }

    #[test]
    fn caches_and_forgets_direct_fallback_origins() {
        let dir = tempfile::tempdir().unwrap();
        let cache =
            CoverArtCache::new(CoverArtCacheOptions::new(dir.path().to_path_buf(), false)).unwrap();
        let origin = CoverArtCache::origin_key("https://music.example.com:4533/rest/getCoverArt");
        assert_eq!(origin.as_deref(), Some("https://music.example.com:4533"));
        assert!(!cache.prefers_direct(origin.as_deref()));

        cache.remember_direct(origin.as_deref());
        assert!(cache.prefers_direct(origin.as_deref()));
        assert!(!cache.prefers_direct(Some("https://other.example.com")));

        cache.forget_direct(origin.as_deref());
        assert!(!cache.prefers_direct(origin.as_deref()));
    }

    #[test]
    fn sniffs_common_image_magic_headers() {
        assert_eq!(
            sniff_image_content_type(&[0xff, 0xd8, 0xff, 0xe0]),
            Some("image/jpeg")
        );
        assert_eq!(
            sniff_image_content_type(&[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            Some("image/png")
        );
        assert_eq!(
            sniff_image_content_type(b"RIFF\x00\x00\x00\x00WEBP"),
            Some("image/webp")
        );
        assert_eq!(sniff_image_content_type(b"plain text"), None);
    }
}
