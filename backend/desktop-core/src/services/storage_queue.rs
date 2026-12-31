use super::Services;
use crate::storage::Storage;
use music_audio_engine::model::LoudnessUpdate;
use music_local_store::Store;
use parking_lot::Mutex;
use serde_json::Value;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::{
    runtime::Runtime,
    sync::{mpsc, oneshot},
};

pub(super) type Job = Box<dyn FnOnce() + Send>;

// Keep reads behind preceding writes without taking the store lock on the audio host.
pub(super) fn start(rt: &Runtime) -> mpsc::Sender<Job> {
    let (tx, mut rx) = mpsc::channel::<Job>(128);
    rt.spawn(async move {
        while let Some(job) = rx.recv().await {
            if let Err(error) = tokio::task::spawn_blocking(job).await {
                eprintln!("Storage task failed: {error}");
            }
        }
    });
    tx
}

impl Services {
    pub(crate) fn request_storage(
        &self,
        mut storage: Storage,
        method: String,
        params: Option<Value>,
        reply: oneshot::Sender<Result<Value, String>>,
    ) {
        let Ok(slot) = self.storage_queue.try_reserve() else {
            let _ = reply.send(Err("STORE_ERROR: Storage queue unavailable".into()));
            return;
        };
        slot.send(Box::new(move || {
            let result = storage
                .execute(&method, params.as_ref())
                .map_err(|(code, message)| format!("{code}: {message}"));
            let _ = reply.send(result);
        }));
    }

    pub(crate) fn cache_loudness(&self, updates: Vec<LoudnessUpdate>) {
        if !updates.is_empty() {
            let store = self.hub.store.clone();
            let job = Box::new(move || persist(store, updates));
            if self.storage_queue.try_send(job).is_err() {
                eprintln!("Loudness cache unavailable, skipping optional measurements");
            }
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
