pub mod crypto;
pub mod header;
pub mod sandbox;

use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use header::{parse_script_header, quality_fallback_chain};
use music_local_store::{Store, UserSourceRecord};
use parking_lot::{Mutex, RwLock};
use sandbox::SandboxHandle;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_SCRIPT_BYTES: usize = 2 * 1024 * 1024;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserSourceStatus {
    pub active_id: Option<String>,
    pub name: Option<String>,
    pub version: Option<String>,
    pub initialized: bool,
    pub sources: BTreeMap<String, Vec<String>>,
    pub error: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedUserSourceUrl {
    pub url: String,
    pub quality: String,
    pub platform: String,
}

pub struct UserSourceService {
    store: Arc<Mutex<Option<Store>>>,
    lifecycle: Mutex<()>,
    sandbox: Mutex<Option<SandboxHandle>>,
    status: RwLock<UserSourceStatus>,
    ignore_ssl: AtomicBool,
    allow_private_net: bool,
}

impl UserSourceService {
    pub fn new(store: Arc<Mutex<Option<Store>>>) -> Self {
        Self::with_network_policy(store, false)
    }

    pub fn with_network_policy(store: Arc<Mutex<Option<Store>>>, allow_private_net: bool) -> Self {
        Self {
            store,
            lifecycle: Mutex::new(()),
            sandbox: Mutex::new(None),
            status: RwLock::new(UserSourceStatus::default()),
            ignore_ssl: AtomicBool::new(false),
            allow_private_net,
        }
    }

    pub fn set_ignore_ssl(&self, ignore_ssl: bool) {
        self.ignore_ssl.store(ignore_ssl, Ordering::Release);
    }

    pub fn list(&self) -> Result<Vec<UserSourceRecord>, String> {
        let guard = self.store.lock();
        let Some(store) = guard.as_ref() else {
            return Err("Local store not open".into());
        };
        store.list_user_sources().map_err(|e| e.to_string())
    }

    pub fn status(&self) -> UserSourceStatus {
        self.status.read().clone()
    }

    pub fn import_script(&self, script: &str, activate: bool) -> Result<UserSourceRecord, String> {
        if script.trim().is_empty() {
            return Err("Source script is empty".into());
        }
        if script.len() > MAX_SCRIPT_BYTES {
            return Err("Source script exceeds 2 MiB limit".into());
        }
        let meta = parse_script_header(script);
        let hash = sha256_hex(script.as_bytes());
        let compressed = gzip_compress(script.as_bytes())?;
        let now = now_secs();
        let record = UserSourceRecord {
            id: format!("lx-{}", &hash[..16]),
            name: meta.name,
            description: meta.description,
            version: meta.version,
            author: meta.author,
            homepage: meta.homepage,
            content_hash: hash,
            active: false,
            created_at: now,
            updated_at: now,
        };
        let saved = {
            let mut guard = self.store.lock();
            let Some(store) = guard.as_mut() else {
                return Err("Local store not open".into());
            };
            store
                .upsert_user_source(&record, &compressed)
                .map_err(|e| e.to_string())?
        };
        if activate {
            self.activate(Some(&saved.id))?;
            let mut out = saved;
            out.active = true;
            return Ok(out);
        }
        Ok(saved)
    }

    pub fn activate(&self, id: Option<&str>) -> Result<UserSourceStatus, String> {
        let _guard = self.lifecycle.lock();
        let loaded = {
            let mut guard = self.store.lock();
            let Some(store) = guard.as_mut() else {
                return Err("Local store not open".into());
            };
            store
                .set_active_user_source(id)
                .map_err(|e| e.to_string())?;
            match id {
                Some(target) => store
                    .get_user_source_script(target)
                    .map_err(|e| e.to_string())?,
                None => None,
            }
        };
        let Some((record, compressed)) = loaded else {
            *self.sandbox.lock() = None;
            let empty = UserSourceStatus::default();
            *self.status.write() = empty.clone();
            return Ok(empty);
        };
        self.load_record(record, &compressed)
    }

    pub fn delete(&self, id: &str) -> Result<bool, String> {
        let _guard = self.lifecycle.lock();
        let was_active = self.status.read().active_id.as_deref() == Some(id);
        let removed = {
            let mut guard = self.store.lock();
            let Some(store) = guard.as_mut() else {
                return Err("Local store not open".into());
            };
            store.delete_user_source(id).map_err(|e| e.to_string())?
        };
        if removed && was_active {
            *self.sandbox.lock() = None;
            *self.status.write() = UserSourceStatus::default();
        }
        Ok(removed)
    }

    // The first status request after a restart must see the persisted selection.
    // Avoid rerunning a failed script on every search until the user reactivates it.
    pub fn active_status(&self) -> Result<UserSourceStatus, String> {
        let _guard = self.lifecycle.lock();
        let status = self.status();
        if status.active_id.is_some() {
            return Ok(status);
        }
        let active = {
            let guard = self.store.lock();
            let Some(store) = guard.as_ref() else {
                return Err("Local store not open".into());
            };
            store.get_active_user_source().map_err(|e| e.to_string())?
        };
        if let Some((record, compressed)) = active {
            return self.load_record(record, &compressed);
        }
        Ok(status)
    }

    pub fn resolve_music_url(
        &self,
        platform: &str,
        requested_quality: &str,
        music_info: Value,
    ) -> Result<ResolvedUserSourceUrl, String> {
        let code = platform.trim().to_ascii_lowercase();
        let status = self.active_status()?;
        if let Some(error) = status.error {
            return Err(error);
        }
        let supported = status.sources.get(&code).cloned().unwrap_or_default();
        if supported.is_empty() {
            return Err(format!(
                "Active LX source does not support platform '{code}'"
            ));
        }
        let chain = quality_fallback_chain(requested_quality, &supported);
        let guard = self.sandbox.lock();
        let Some(handle) = guard.as_ref() else {
            return Err("No active LX custom audio source loaded".into());
        };
        let mut last_err = String::from("No supported quality available");
        for quality in chain {
            match handle.request_music_url(&code, &quality, music_info.clone()) {
                Ok(url) => {
                    return Ok(ResolvedUserSourceUrl {
                        url,
                        quality,
                        platform: code,
                    });
                }
                Err(err) => last_err = err,
            }
        }
        Err(last_err)
    }

    fn load_record(
        &self,
        record: UserSourceRecord,
        compressed: &[u8],
    ) -> Result<UserSourceStatus, String> {
        let script_bytes = gzip_decompress(compressed)?;
        let script = String::from_utf8(script_bytes)
            .map_err(|e| format!("Stored source script is not valid UTF-8: {e}"))?;
        let meta = parse_script_header(&script);
        let ignore_ssl = self.ignore_ssl.load(Ordering::Acquire);
        match SandboxHandle::spawn_default(script, meta, ignore_ssl, self.allow_private_net) {
            Ok((handle, init)) => {
                *self.sandbox.lock() = Some(handle);
                let next = UserSourceStatus {
                    active_id: Some(record.id),
                    name: Some(record.name),
                    version: Some(record.version),
                    initialized: true,
                    sources: init.sources,
                    error: None,
                };
                *self.status.write() = next.clone();
                Ok(next)
            }
            Err(err) => {
                *self.sandbox.lock() = None;
                let failed = UserSourceStatus {
                    active_id: Some(record.id),
                    name: Some(record.name),
                    version: Some(record.version),
                    initialized: false,
                    sources: BTreeMap::new(),
                    error: Some(err.clone()),
                };
                *self.status.write() = failed;
                Err(err)
            }
        }
    }
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

fn gzip_compress(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut enc = GzEncoder::new(Vec::new(), Compression::default());
    enc.write_all(bytes).map_err(|e| e.to_string())?;
    enc.finish().map_err(|e| e.to_string())
}

fn gzip_decompress(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut dec = GzDecoder::new(bytes);
    let mut out = Vec::new();
    dec.read_to_end(&mut out).map_err(|e| e.to_string())?;
    Ok(out)
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests;
