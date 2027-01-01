pub mod bundle_spec;
pub mod encoder;
pub mod model_manager;
pub mod onnx_encoder;
pub mod preprocess;
pub mod remote_fetch;
pub(crate) mod runtime_extract;

#[cfg(test)]
mod remote_fetch_tests;

pub use encoder::{default_encoder, AcousticProjectionEncoder, ClapEncoder, CLAP_EMBED_DIM};
pub use model_manager::{
    platform_ort_dylib_filename, platform_runtime_spec, resolve_mirror_base, verify_sha256_file,
    ClapBundleSpec, ClapModelManager, ClapModelSpec, ModelDownloadState, ModelDownloadStatus,
    CLAP_MODEL_FILENAME, DEFAULT_CLAP_MODEL_VERSION, HF_CHINA_MIRROR, HF_GLOBAL_MIRROR,
    STAGE_ERROR, STAGE_IDLE, STAGE_MODEL, STAGE_READY, STAGE_RUNTIME, STAGE_VERIFYING,
};
pub use onnx_encoder::{discover_ort_dylib, OnnxClapEncoder};
pub use preprocess::{
    compute_log_mel, decode_representative_window, preprocess_audio_file, resample_to_48k_mono,
    LogMelSpectrogram, CLAP_FFT_SIZE, CLAP_HOP_LENGTH, CLAP_MEL_BINS, CLAP_TARGET_SAMPLE_RATE,
};
pub use remote_fetch::{
    assemble_clips_to_log_mel, build_remote_http_client, decode_pcm_from_bytes,
    fetch_remote_track_mel, RemoteTrackAnalyzeInput,
};

use crate::error::{ServiceError, ServiceResult};
use crate::recommendation::index::VectorIndex;
use music_local_store::{quantize_i8, LocalTrack, Store, TrackEmbeddingRecord};
use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

pub type FailedPersistHook = Arc<dyn Fn(HashMap<String, String>) + Send + Sync>;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ClapJobState {
    Idle,
    Running,
    Paused,
    Completed,
    Error,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClapJobStatus {
    pub state: ClapJobState,
    pub model_version: String,
    pub backend: String,
    pub processed: usize,
    pub total: usize,
    pub skipped: usize,
    pub failed: usize,
    pub last_error: Option<String>,
}

pub fn file_fingerprint(size_bytes: i64, mtime_ms: i64) -> String {
    format!("{size_bytes}:{mtime_ms}")
}

/// Coordinates incremental CLAP audio embedding extraction for recommendations.
#[derive(Clone)]
pub struct ClapExtractor {
    pub model_version: String,
    encoder: Arc<dyn ClapEncoder>,
    pause_flag: Arc<AtomicBool>,
    cancel_flag: Arc<AtomicBool>,
    status: Arc<RwLock<ClapJobStatus>>,
    failed_fingerprints: Arc<RwLock<HashMap<String, String>>>,
    failed_persist_hook: Arc<RwLock<Option<FailedPersistHook>>>,
}

impl ClapExtractor {
    pub fn new(model_version: impl Into<String>, encoder: Arc<dyn ClapEncoder>) -> Self {
        let model_version = model_version.into();
        let backend = encoder.backend_name().to_string();
        Self {
            status: Arc::new(RwLock::new(ClapJobStatus {
                state: ClapJobState::Idle,
                model_version: model_version.clone(),
                backend,
                processed: 0,
                total: 0,
                skipped: 0,
                failed: 0,
                last_error: None,
            })),
            failed_fingerprints: Arc::new(RwLock::new(HashMap::new())),
            failed_persist_hook: Arc::new(RwLock::new(None)),
            model_version,
            encoder,
            pause_flag: Arc::new(AtomicBool::new(false)),
            cancel_flag: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn set_failed_store(&self, initial: HashMap<String, String>, hook: FailedPersistHook) {
        *self.failed_fingerprints.write() = initial;
        *self.failed_persist_hook.write() = Some(hook);
    }

    pub fn clear_failed(&self, library_id: &str) {
        let prefix = format!("{library_id}:");
        let snapshot = {
            let mut guard = self.failed_fingerprints.write();
            let before = guard.len();
            guard.retain(|k, _| !k.starts_with(&prefix));
            (guard.len() != before).then(|| guard.clone())
        };
        if let (Some(map), Some(hook)) = (snapshot, self.failed_persist_hook.read().clone()) {
            hook(map);
        }
    }

    pub(crate) fn is_failed_fingerprint(&self, library_id: &str, track_id: &str, fp: &str) -> bool {
        if fp.is_empty() {
            return false;
        }
        self.failed_fingerprints
            .read()
            .get(&format!("{library_id}:{track_id}"))
            .is_some_and(|prev| prev == fp)
    }

    pub(crate) fn record_failed_fingerprint(&self, library_id: &str, track_id: &str, fp: &str) {
        if fp.is_empty() {
            return;
        }
        let key = format!("{library_id}:{track_id}");
        let snapshot = {
            let mut guard = self.failed_fingerprints.write();
            if guard.get(&key).is_some_and(|prev| prev == fp) {
                return;
            }
            guard.insert(key, fp.to_string());
            guard.clone()
        };
        if let Some(hook) = self.failed_persist_hook.read().clone() {
            hook(snapshot);
        }
    }

    pub fn status(&self) -> ClapJobStatus {
        self.status.read().clone()
    }

    pub fn pause(&self) {
        self.pause_flag.store(true, Ordering::SeqCst);
    }

    pub fn cancel(&self) {
        self.cancel_flag.store(true, Ordering::SeqCst);
    }

    /// Incrementally extracts embeddings and classifications for tracks whose fingerprint changed.
    pub fn extract_library(
        &self,
        store: &mut Store,
        library_id: &str,
        target_index: &VectorIndex,
    ) -> ServiceResult<ClapJobStatus> {
        self.pause_flag.store(false, Ordering::SeqCst);
        self.cancel_flag.store(false, Ordering::SeqCst);

        let existing = store
            .track_embedding_fingerprints(library_id, &self.model_version)
            .map_err(|e| ServiceError::Storage(e.to_string()))?;
        let tracks = store
            .list_tracks_for_recommendation(library_id)
            .map_err(|e| ServiceError::Storage(e.to_string()))?;

        let total = tracks.len();
        let (mut processed, mut skipped, mut failed) = (0usize, 0usize, 0usize);
        let mut last_error = None;
        self.set_progress(ClapJobState::Running, 0, total, 0, 0, None);

        for track in &tracks {
            if self.cancel_flag.load(Ordering::SeqCst) {
                self.set_progress(
                    ClapJobState::Idle,
                    processed,
                    total,
                    skipped,
                    failed,
                    last_error,
                );
                return Ok(self.status());
            }
            if self.pause_flag.load(Ordering::SeqCst) {
                self.set_progress(
                    ClapJobState::Paused,
                    processed,
                    total,
                    skipped,
                    failed,
                    last_error,
                );
                return Ok(self.status());
            }
            let fp = file_fingerprint(track.size_bytes, track.mtime_ms);
            if existing.get(&track.id).is_some_and(|prev| prev == &fp) {
                skipped += 1;
                continue;
            }
            if let Err(err) = self.extract_one(store, library_id, track, &fp) {
                failed += 1;
                last_error = Some(format!("{}: {err}", track.id));
                self.set_progress(
                    ClapJobState::Running,
                    processed,
                    total,
                    skipped,
                    failed,
                    last_error.clone(),
                );
                continue;
            }
            processed += 1;
            self.set_progress(
                ClapJobState::Running,
                processed,
                total,
                skipped,
                failed,
                last_error.clone(),
            );
        }

        let _ = target_index.load_track_embeddings(store, library_id, &self.model_version);
        self.set_progress(
            ClapJobState::Completed,
            processed,
            total,
            skipped,
            failed,
            last_error,
        );
        Ok(self.status())
    }

    fn extract_one(
        &self,
        store: &mut Store,
        library_id: &str,
        track: &LocalTrack,
        fingerprint: &str,
    ) -> ServiceResult<()> {
        let mel = preprocess_audio_file(Path::new(&track.path))?;
        let raw_vec = self.encoder.embed(&mel)?;
        self.persist_track_embedding(store, library_id, &track.id, fingerprint, &raw_vec)
    }

    pub(crate) fn persist_track_embedding(
        &self,
        store: &mut Store,
        library_id: &str,
        track_id: &str,
        fingerprint: &str,
        raw_vec: &[f32],
    ) -> ServiceResult<()> {
        let quantized = quantize_i8(raw_vec)
            .ok_or_else(|| ServiceError::Other("zero-norm embedding".into()))?;
        let now = now_millis();

        store
            .upsert_track_embedding(&TrackEmbeddingRecord {
                library_id: library_id.to_string(),
                track_id: track_id.to_string(),
                model_version: self.model_version.clone(),
                file_fingerprint: fingerprint.to_string(),
                vector: quantized,
                updated_at: now,
            })
            .map_err(|e| ServiceError::Storage(e.to_string()))?;

        Ok(())
    }

    fn set_progress(
        &self,
        state: ClapJobState,
        processed: usize,
        total: usize,
        skipped: usize,
        failed: usize,
        last_error: Option<String>,
    ) {
        let mut st = self.status.write();
        st.state = state;
        st.processed = processed;
        st.total = total;
        st.skipped = skipped;
        st.failed = failed;
        st.last_error = last_error;
    }
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}
