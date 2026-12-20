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

pub struct LocalLibraryService {
    store: Arc<Mutex<Option<Store>>>,
    scans: Arc<Mutex<HashMap<String, ScanStatus>>>,
    watchers: Mutex<HashMap<String, WatcherHandle>>,
}

impl LocalLibraryService {
    pub fn new(store: Arc<Mutex<Option<Store>>>) -> Self {
        Self {
            store,
            scans: Arc::new(Mutex::new(HashMap::new())),
            watchers: Mutex::new(HashMap::new()),
        }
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
        {
            let mut guard = self.store.lock();
            let store = guard
                .as_mut()
                .ok_or_else(|| ServiceError::Other("Local store is not open".into()))?;
            store
                .register_local_library(library_id, name, &normalized)
                .map_err(|e| ServiceError::Other(e.to_string()))?;
        }
        self.restart_watcher(library_id.to_string(), &normalized);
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
        let lib_id = library_id.clone();
        std::thread::Builder::new()
            .name(format!("local-scan-{library_id}"))
            .spawn(move || {
                let _ = run_scan_blocking(&store, &scans, &lib_id, full);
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
        run_scan_blocking(&self.store, &self.scans, library_id, full)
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
                let relevant = event.paths.iter().any(|p| {
                    scanner::is_audio_file(p)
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
        let lib_id = library_id.clone();
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(async move {
                while rx.recv().await.is_some() {
                    tokio::time::sleep(Duration::from_millis(WATCH_DEBOUNCE_MS)).await;
                    while rx.try_recv().is_ok() {}
                    let s = Arc::clone(&store);
                    let sc = Arc::clone(&scans);
                    let id = lib_id.clone();
                    let _ = tokio::task::spawn_blocking(move || {
                        let _ = run_scan_blocking(&s, &sc, &id, false);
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
    library_id: &str,
    full: bool,
) -> ServiceResult<ScanStatus> {
    let (folders, existing) = {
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
        (folders, existing)
    };

    let scans_progress = Arc::clone(scans);
    let lib_progress = library_id.to_string();
    let batch = scanner::scan_library_folders(
        library_id,
        &folders,
        &existing,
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

    let persist_result = (|| -> ServiceResult<()> {
        let mut guard = store.lock();
        let db = guard
            .as_mut()
            .ok_or_else(|| ServiceError::Other("Local store is not open".into()))?;
        // Persist covers before tracks so track cover_id references resolve cleanly.
        for chunk in batch.covers.chunks(UPSERT_BATCH_SIZE) {
            db.upsert_local_tracks_and_covers(&[], chunk)
                .map_err(|e| ServiceError::Other(e.to_string()))?;
        }
        for chunk in batch.tracks.chunks(UPSERT_BATCH_SIZE) {
            db.upsert_local_tracks_and_covers(chunk, &[])
                .map_err(|e| ServiceError::Other(e.to_string()))?;
        }
        db.prune_local_tracks(library_id, &batch.seen_ids)
            .map_err(|e| ServiceError::Other(e.to_string()))?;
        Ok(())
    })();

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
