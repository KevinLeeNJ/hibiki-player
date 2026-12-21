pub mod lyrics;
mod query_dispatch;
pub mod scanner;

pub use query_dispatch::{dispatch_query, LocalLibraryAction};

use crate::error::{ServiceError, ServiceResult};
use music_local_store::{LocalLibraryFolder, Store};
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc;

const WATCH_DEBOUNCE_MS: u64 = 2_000;
const UPSERT_BATCH_SIZE: usize = 64;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanStatus {
    pub scanning: bool,
    pub count: usize,
    pub folder_count: usize,
}

struct WatcherHandle {
    _watcher: RecommendedWatcher,
}

type CoverPurgeHook = Arc<dyn Fn(Vec<String>) + Send + Sync>;

pub struct LocalLibraryService {
    store: Arc<Mutex<Option<Store>>>,
    scans: Arc<Mutex<HashMap<String, ScanStatus>>>,
    watchers: Mutex<HashMap<String, WatcherHandle>>,
    cover_purge_hook: Arc<Mutex<Option<CoverPurgeHook>>>,
}

impl LocalLibraryService {
    pub fn new(store: Arc<Mutex<Option<Store>>>) -> Self {
        Self {
            store,
            scans: Arc::new(Mutex::new(HashMap::new())),
            watchers: Mutex::new(HashMap::new()),
            cover_purge_hook: Arc::new(Mutex::new(None)),
        }
    }

    pub fn set_cover_purge_hook(&self, hook: CoverPurgeHook) {
        *self.cover_purge_hook.lock() = Some(hook);
    }

    pub fn library_ids_matching_paths(&self, file_paths: &[String]) -> Vec<String> {
        let lower_paths: Vec<String> = file_paths
            .iter()
            .map(|p| p.replace('\\', "/").to_lowercase())
            .collect();
        let guard = self.store.lock();
        let Some(db) = guard.as_ref() else {
            return Vec::new();
        };
        let ids: Vec<String> = self.watchers.lock().keys().cloned().collect();
        ids.into_iter()
            .filter(|lib_id| {
                db.list_local_library_folders(lib_id)
                    .ok()
                    .is_some_and(|folders| {
                        folders.iter().any(|f| {
                            let root = f.path.replace('\\', "/").to_lowercase();
                            lower_paths.iter().any(|p| p.starts_with(&root))
                        })
                    })
            })
            .collect()
    }

    pub fn shutdown(&self) {
        self.watchers.lock().clear();
    }

    pub fn register(
        &self,
        library_id: &str,
        name: &str,
        folders: &[String],
    ) -> ServiceResult<Vec<LocalLibraryFolder>> {
        if library_id.trim().is_empty() {
            return Err(ServiceError::InvalidRequest("libraryId is required".into()));
        }
        let normalized = scanner::normalize_folder_list(library_id, folders);
        let changed = {
            let mut guard = self.store.lock();
            let store = guard
                .as_mut()
                .ok_or_else(|| ServiceError::Other("Local store is not open".into()))?;
            store
                .register_local_library(library_id, name, &normalized)
                .map_err(|e| ServiceError::Other(e.to_string()))?
        };
        if changed || !self.watchers.lock().contains_key(library_id) {
            self.restart_watcher(library_id.to_string(), &normalized);
        }
        Ok(normalized)
    }

    pub fn delete(&self, library_id: &str) -> ServiceResult<()> {
        self.watchers.lock().remove(library_id);
        self.scans.lock().remove(library_id);
        let mut guard = self.store.lock();
        let store = guard
            .as_mut()
            .ok_or_else(|| ServiceError::Other("Local store is not open".into()))?;
        store
            .delete_local_library(library_id)
            .map_err(|e| ServiceError::Other(e.to_string()))
    }

    pub fn scan_status(&self, library_id: &str) -> ScanStatus {
        self.scans
            .lock()
            .get(library_id)
            .cloned()
            .unwrap_or_default()
    }

    pub fn start_scan(&self, library_id: String, full: bool) -> ServiceResult<ScanStatus> {
        {
            let mut scans = self.scans.lock();
            if scans.get(&library_id).is_some_and(|s| s.scanning) {
                return Ok(scans.get(&library_id).cloned().unwrap_or_default());
            }
            scans.insert(
                library_id.clone(),
                ScanStatus {
                    scanning: true,
                    count: 0,
                    folder_count: 0,
                },
            );
        }
        let store = Arc::clone(&self.store);
        let scans = Arc::clone(&self.scans);
        let purge_hook = Arc::clone(&self.cover_purge_hook);
        let lib_id = library_id.clone();
        std::thread::Builder::new()
            .name(format!("local-scan-{library_id}"))
            .spawn(move || {
                let _ = run_scan_blocking(&store, &scans, &purge_hook, &lib_id, full);
            })
            .map_err(|e| {
                self.scans.lock().insert(library_id, ScanStatus::default());
                ServiceError::Other(format!("Failed to start scan thread: {e}"))
            })?;
        Ok(ScanStatus {
            scanning: true,
            count: 0,
            folder_count: 0,
        })
    }

    pub fn scan_blocking(&self, library_id: &str, full: bool) -> ServiceResult<ScanStatus> {
        run_scan_blocking(
            &self.store,
            &self.scans,
            &self.cover_purge_hook,
            library_id,
            full,
        )
    }

    pub fn query(&self, library_id: &str, action: LocalLibraryAction) -> ServiceResult<Value> {
        let mut guard = self.store.lock();
        let store = guard
            .as_mut()
            .ok_or_else(|| ServiceError::Other("Local store is not open".into()))?;
        dispatch_query(store, library_id, action)
    }

    fn restart_watcher(&self, library_id: String, folders: &[LocalLibraryFolder]) {
        self.watchers.lock().remove(&library_id);
        let existing_dirs: Vec<_> = folders
            .iter()
            .filter(|f| Path::new(&f.path).is_dir())
            .map(|f| f.path.clone())
            .collect();
        if existing_dirs.is_empty() {
            return;
        }
        let (tx, mut rx) = mpsc::unbounded_channel::<()>();
        let Ok(mut watcher) = notify::recommended_watcher(move |res: notify::Result<Event>| {
            if let Ok(event) = res {
                let dir_mutated = event.kind.is_create()
                    || event.kind.is_remove()
                    || matches!(
                        event.kind,
                        notify::EventKind::Modify(notify::event::ModifyKind::Name(_))
                    );
                let relevant = dir_mutated
                    || event.paths.iter().any(|p| {
                        scanner::is_audio_file(p)
                            || scanner::is_cover_image_file(p)
                            || p.extension()
                                .and_then(|e| e.to_str())
                                .is_some_and(|e| e.eq_ignore_ascii_case("lrc"))
                    });
                if relevant {
                    let _ = tx.send(());
                }
            }
        }) else {
            return;
        };
        let mut watched_any = false;
        for dir in &existing_dirs {
            if watcher
                .watch(Path::new(dir), RecursiveMode::Recursive)
                .is_ok()
            {
                watched_any = true;
            }
        }
        if !watched_any {
            return;
        }
        let store = Arc::clone(&self.store);
        let scans = Arc::clone(&self.scans);
        let purge_hook = Arc::clone(&self.cover_purge_hook);
        let lib_id = library_id.clone();
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(async move {
                while rx.recv().await.is_some() {
                    tokio::time::sleep(Duration::from_millis(WATCH_DEBOUNCE_MS)).await;
                    while rx.try_recv().is_ok() {}
                    let s = Arc::clone(&store);
                    let sc = Arc::clone(&scans);
                    let ph = Arc::clone(&purge_hook);
                    let id = lib_id.clone();
                    let _ = tokio::task::spawn_blocking(move || {
                        let _ = run_scan_blocking(&s, &sc, &ph, &id, false);
                    })
                    .await;
                }
            });
        }
        self.watchers
            .lock()
            .insert(library_id, WatcherHandle { _watcher: watcher });
    }
}

fn run_scan_blocking(
    store: &Arc<Mutex<Option<Store>>>,
    scans: &Arc<Mutex<HashMap<String, ScanStatus>>>,
    purge_hook: &Arc<Mutex<Option<CoverPurgeHook>>>,
    library_id: &str,
    full: bool,
) -> ServiceResult<ScanStatus> {
    let (folders, existing, cached_dirs) = {
        let guard = store.lock();
        let Some(db) = guard.as_ref() else {
            scans
                .lock()
                .insert(library_id.to_string(), ScanStatus::default());
            return Err(ServiceError::Other("Local store is not open".into()));
        };
        let folders = db
            .list_local_library_folders(library_id)
            .map_err(|e| ServiceError::Other(e.to_string()))?;
        let existing = db
            .local_track_fingerprints(library_id)
            .map_err(|e| ServiceError::Other(e.to_string()))?;
        let cached_dirs = db
            .local_dir_cache_list(library_id)
            .map_err(|e| ServiceError::Other(e.to_string()))?;
        (folders, existing, cached_dirs)
    };

    let scans_progress = Arc::clone(scans);
    let lib_progress = library_id.to_string();
    let batch = scanner::scan_library_folders(
        library_id,
        &folders,
        &existing,
        &cached_dirs,
        full,
        move |count, folder_count| {
            scans_progress.lock().insert(
                lib_progress.clone(),
                ScanStatus {
                    scanning: true,
                    count,
                    folder_count,
                },
            );
        },
    );

    let tracks_unchanged = batch.tracks.is_empty()
        && batch.covers.is_empty()
        && batch.seen_ids.len() == existing.len();
    let persist_result = if tracks_unchanged && !batch.dirs_changed {
        Ok(())
    } else {
        (|| -> ServiceResult<()> {
            let mut guard = store.lock();
            let db = guard
                .as_mut()
                .ok_or_else(|| ServiceError::Other("Local store is not open".into()))?;
            let mut cover_prefixes_to_purge = Vec::new();
            if !tracks_unchanged {
                // Persist covers before tracks so track cover_id references resolve cleanly.
                for chunk in batch.covers.chunks(UPSERT_BATCH_SIZE) {
                    db.upsert_local_tracks_and_covers(&[], chunk)
                        .map_err(|e| ServiceError::Other(e.to_string()))?;
                }
                for chunk in batch.tracks.chunks(UPSERT_BATCH_SIZE) {
                    db.upsert_local_tracks_and_covers(chunk, &[])
                        .map_err(|e| ServiceError::Other(e.to_string()))?;
                }
                let removed_ids = db
                    .prune_local_tracks_returning_ids(library_id, &batch.seen_ids)
                    .map_err(|e| ServiceError::Other(e.to_string()))?;
                let _ = db.prune_orphaned_local_covers();

                let refs = crate::streaming::cleanup::build_entity_refs_for_local_tracks(
                    library_id,
                    &batch.tracks,
                );
                let now_ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_or(0, |d| d.as_millis() as i64);
                let mut orphans = db.reconcile_entity_refs(&refs, now_ms).unwrap_or_default();
                orphans.extend(
                    db.delete_local_track_caches(library_id, &removed_ids)
                        .unwrap_or_default(),
                );
                if !orphans.is_empty() {
                    let (meta_prefixes, cover_prefixes) =
                        crate::streaming::cleanup::build_cleanup_prefixes(&orphans, None);
                    let _ = db.delete_metadata_cache_by_prefixes(&meta_prefixes);
                    cover_prefixes_to_purge = cover_prefixes;
                }
            }
            if batch.dirs_changed {
                db.replace_local_dir_cache(library_id, &batch.dir_entries)
                    .map_err(|e| ServiceError::Other(e.to_string()))?;
            }
            drop(guard);
            if !cover_prefixes_to_purge.is_empty() {
                if let Some(hook) = purge_hook.lock().clone() {
                    hook(cover_prefixes_to_purge);
                }
            }
            Ok(())
        })()
    };

    let final_status = ScanStatus {
        scanning: false,
        count: batch.seen_ids.len(),
        folder_count: batch.folder_count,
    };
    scans
        .lock()
        .insert(library_id.to_string(), final_status.clone());
    persist_result?;
    Ok(final_status)
}

#[cfg(test)]
mod tests;
