use super::Services;
use music_audio_engine::model::LoudnessUpdate;
use music_local_store::Store;
use parking_lot::Mutex;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::{runtime::Runtime, sync::mpsc};

// Serialize provisional and final measurements without blocking the host's
// audio command loop on the shared database mutex or a SQLite commit.
pub(super) fn start(
    rt: &Runtime,
    store: Arc<Mutex<Option<Store>>>,
) -> mpsc::Sender<Vec<LoudnessUpdate>> {
    let (tx, mut rx) = mpsc::channel(16);
    rt.spawn(async move {
        while let Some(batch) = rx.recv().await {
            let store = store.clone();
            if let Err(error) = tokio::task::spawn_blocking(move || persist(store, batch)).await {
                eprintln!("Loudness cache task failed: {error}");
            }
        }
    });
    tx
}

impl Services {
    pub(crate) fn cache_loudness(&self, updates: Vec<LoudnessUpdate>) {
        if !updates.is_empty() && self.loudness.try_send(updates).is_err() {
            eprintln!("Loudness cache unavailable, skipping optional measurements");
        }
    }
}

fn persist(store: Arc<Mutex<Option<Store>>>, batch: Vec<LoudnessUpdate>) {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64);
    let mut guard = store.lock();
    let Some(store) = guard.as_mut() else { return };
    for update in batch {
        if let Err(error) = store.put_track_loudness(
            &update.cache_key,
            update.track_gain_db,
            update.track_peak,
            now,
        ) {
            eprintln!("Loudness cache write failed: {error}");
        }
    }
}
