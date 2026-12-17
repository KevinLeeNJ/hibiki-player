mod disk;
mod memory;

pub use disk::{decode_cache_record, encode_cache_record, normalize_image_content_type};

use crate::error::{ServiceError, ServiceResult};
use memory::MemoryLru;
use parking_lot::Mutex;
use reqwest::redirect::Policy;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;
use tokio::sync::broadcast;

const DEFAULT_MAX_DISK_BYTES: usize = 512 * 1024 * 1024;
const DEFAULT_MAX_MEMORY_BYTES: usize = 64 * 1024 * 1024;
const DEFAULT_MAX_MEMORY_ENTRIES: usize = 500;
const DEFAULT_PRUNE_INTERVAL_MS: u64 = 60_000;
const MAX_REDIRECTS: usize = 3;
const MAX_SINGLE_FILE_BYTES: usize = 16 * 1024 * 1024;
const REQUEST_TIMEOUT_SECS: u64 = 20;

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
    loopback_client: reqwest::Client,
    memory: Mutex<MemoryLru>,
    in_flight: Mutex<HashMap<String, broadcast::Sender<InFlightResult>>>,
    dir_ensured: AtomicBool,
    last_prune_ms: AtomicU64,
    pruning: AtomicBool,
}

impl CoverArtCache {
    pub fn new(options: CoverArtCacheOptions) -> ServiceResult<Self> {
        let client = reqwest::Client::builder()
            .danger_accept_invalid_certs(options.ignore_ssl)
            .redirect(Policy::limited(MAX_REDIRECTS))
            .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS))
            .build()
            .map_err(|e| ServiceError::Http(e.to_string()))?;
        let loopback_client = reqwest::Client::builder()
            .danger_accept_invalid_certs(options.ignore_ssl)
            .no_proxy()
            .redirect(Policy::limited(MAX_REDIRECTS))
            .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS))
            .build()
            .map_err(|e| ServiceError::Http(e.to_string()))?;
        Ok(Self {
            options,
            client,
            loopback_client,
            memory: Mutex::new(MemoryLru::default()),
            in_flight: Mutex::new(HashMap::new()),
            dir_ensured: AtomicBool::new(false),
            last_prune_ms: AtomicU64::new(0),
            pruning: AtomicBool::new(false),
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

        let outcome = self.fetch_upstream(target_url).await;
        let broadcast_val = match &outcome {
            Ok(entry) => {
                self.insert_memory(cache_key, entry.clone());
                self.write_disk_entry(cache_key, entry).await;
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

    async fn ensure_cache_dir(&self) -> std::io::Result<()> {
        if self.dir_ensured.load(Ordering::Relaxed) {
            return Ok(());
        }
        tokio::fs::create_dir_all(&self.options.cache_dir).await?;
        self.dir_ensured.store(true, Ordering::Relaxed);
        Ok(())
    }

    async fn read_disk_entry(&self, cache_key: &str) -> Option<CachedCoverEntry> {
        let raw = tokio::fs::read(self.disk_path_for_key(cache_key))
            .await
            .ok()?;
        decode_cache_record(&raw)
    }

    async fn write_disk_entry(&self, cache_key: &str, entry: &CachedCoverEntry) {
        if entry.bytes.len() > MAX_SINGLE_FILE_BYTES {
            return;
        }
        let Ok(record) = encode_cache_record(entry) else {
            return;
        };
        if self.ensure_cache_dir().await.is_err() {
            return;
        }
        let target = self.disk_path_for_key(cache_key);
        let nonce = disk::now_nanos();
        let tmp = target.with_extension(format!("{}.{}.tmp", std::process::id(), nonce));
        if tokio::fs::write(&tmp, record).await.is_ok() {
            let _ = tokio::fs::rename(&tmp, &target).await;
            self.maybe_prune_disk().await;
        } else {
            let _ = tokio::fs::remove_file(&tmp).await;
        }
    }

    async fn maybe_prune_disk(&self) {
        let now = disk::now_millis();
        let last = self.last_prune_ms.load(Ordering::Relaxed);
        if now.saturating_sub(last) < self.options.prune_interval_ms {
            return;
        }
        if self.pruning.swap(true, Ordering::AcqRel) {
            return;
        }
        self.last_prune_ms.store(now, Ordering::Relaxed);
        let _ = disk::prune_disk_dir(&self.options.cache_dir, self.options.max_disk_bytes).await;
        self.pruning.store(false, Ordering::Release);
    }

    async fn fetch_upstream(&self, target_url: &str) -> ServiceResult<CachedCoverEntry> {
        let is_loopback = url::Url::parse(target_url)
            .ok()
            .and_then(|u| u.host_str().map(String::from))
            .is_some_and(|h| matches!(h.as_str(), "localhost" | "127.0.0.1" | "::1" | "[::1]"));
        let client = if is_loopback {
            &self.loopback_client
        } else {
            &self.client
        };
        let response = client
            .get(target_url)
            .header(
                reqwest::header::ACCEPT,
                "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8",
            )
            .send()
            .await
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
        let raw_ct = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        let Some(content_type) = normalize_image_content_type(raw_ct) else {
            return Err(ServiceError::UpstreamStatus {
                status: 502,
                message: "Upstream response is not an image".into(),
            });
        };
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
        Ok(CachedCoverEntry {
            bytes: body.to_vec(),
            content_type,
        })
    }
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

        let cache2 =
            CoverArtCache::new(CoverArtCacheOptions::new(dir.path().to_path_buf(), false)).unwrap();
        let c = cache2.get_cover("k1", &url).await.unwrap();
        assert_eq!(c.bytes, vec![1, 2, 3, 4]);
        assert_eq!(hits.load(Ordering::SeqCst), 1);
    }
}
