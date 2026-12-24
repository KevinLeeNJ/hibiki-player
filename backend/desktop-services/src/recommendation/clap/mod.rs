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
    CLAP_MODEL_FILENAME, DEFAULT_CLAP_MODEL_VERSION, GENRE_TABLE_FILENAME, HF_CHINA_MIRROR,
    HF_GLOBAL_MIRROR, STAGE_ERROR, STAGE_GENRE_TABLE, STAGE_IDLE, STAGE_MODEL, STAGE_READY,
    STAGE_RUNTIME, STAGE_VERIFYING,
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
use crate::recommendation::genre_taxonomy::{
    classify_track_embedding, GenreTextTable, DEFAULT_SUB_GENRE_THRESHOLD,
};
use crate::recommendation::index::VectorIndex;
use crate::recommendation::language::detect_language;
use music_local_store::{quantize_i8, LocalTrack, Store, TrackEmbeddingRecord};
use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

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
    pub last_error: Option<String>,
}

pub fn file_fingerprint(size_bytes: i64, mtime_ms: i64) -> String {
    format!("{size_bytes}:{mtime_ms}")
}

/// Coordinates incremental low-priority CLAP embedding extraction, zero-shot genre tagging,
/// and orthogonal language classification.
#[derive(Clone)]
pub struct ClapExtractor {
    pub model_version: String,
    encoder: Arc<dyn ClapEncoder>,
    genre_table: Option<Arc<GenreTextTable>>,
    pause_flag: Arc<AtomicBool>,
    cancel_flag: Arc<AtomicBool>,
    status: Arc<RwLock<ClapJobStatus>>,
}

impl ClapExtractor {
    pub fn new(
        model_version: impl Into<String>,
        encoder: Arc<dyn ClapEncoder>,
        genre_table: Option<Arc<GenreTextTable>>,
    ) -> Self {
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
                last_error: None,
            })),
            model_version,
            encoder,
            genre_table,
            pause_flag: Arc::new(AtomicBool::new(false)),
            cancel_flag: Arc::new(AtomicBool::new(false)),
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

    /// Incrementally extracts embeddings for tracks whose `file_fingerprint` changed or is absent.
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
        let mut processed = 0usize;
        let mut skipped = 0usize;
        self.set_progress(ClapJobState::Running, processed, total, skipped, None);

        for track in &tracks {
            if self.cancel_flag.load(Ordering::SeqCst) {
                self.set_progress(ClapJobState::Idle, processed, total, skipped, None);
                return Ok(self.status());
            }
            if self.pause_flag.load(Ordering::SeqCst) {
                self.set_progress(ClapJobState::Paused, processed, total, skipped, None);
                return Ok(self.status());
            }
            let fp = file_fingerprint(track.size_bytes, track.mtime_ms);
            if existing.get(&track.id).is_some_and(|prev| prev == &fp) {
                skipped += 1;
                continue;
            }
            if let Err(err) = self.extract_one(store, library_id, track, &fp) {
                self.set_progress(
                    ClapJobState::Error,
                    processed,
                    total,
                    skipped,
                    Some(format!("{}: {err}", track.id)),
                );
                continue;
            }
            processed += 1;
            self.set_progress(ClapJobState::Running, processed, total, skipped, None);
        }

        let _ = target_index.load_track_embeddings(store, library_id, &self.model_version);
        self.set_progress(ClapJobState::Completed, processed, total, skipped, None);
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
        let inst_prob = self.encoder.instrumental_probability(&mel);
        self.persist_track_analysis(
            store,
            library_id,
            &track.id,
            fingerprint,
            track.lyrics.as_deref(),
            &track.genres,
            &track.artist_name,
            &raw_vec,
            inst_prob,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn persist_track_analysis(
        &self,
        store: &mut Store,
        library_id: &str,
        track_id: &str,
        fingerprint: &str,
        lyrics: Option<&str>,
        genres: &[String],
        artist_name: &str,
        raw_vec: &[f32],
        inst_prob: Option<f32>,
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

        let lang = detect_language(lyrics, None, genres, Some(artist_name), inst_prob);
        if let Some(table) = self.genre_table.as_ref() {
            let mut cls = classify_track_embedding(
                library_id,
                track_id,
                raw_vec,
                table,
                DEFAULT_SUB_GENRE_THRESHOLD,
                now,
            )?;
            if let Some(l) = lang {
                cls.language = Some(l.language.as_str().to_string());
                cls.language_source = Some(l.source.to_string());
            }
            store
                .upsert_track_classification(&cls)
                .map_err(|e| ServiceError::Storage(e.to_string()))?;
        } else {
            let primary_genre = genres
                .iter()
                .find_map(|g| crate::recommendation::normalize_genre_tag(g))
                .map(str::to_string)
                .or_else(|| {
                    inst_prob
                        .is_some_and(|p| p >= 0.72)
                        .then(|| "instrumental".to_string())
                })
                .unwrap_or_default();
            if !primary_genre.is_empty() || lang.is_some() {
                let cls = music_local_store::TrackClassification {
                    library_id: library_id.to_string(),
                    track_id: track_id.to_string(),
                    model_version: self.model_version.clone(),
                    primary_genre,
                    primary_score: 0.0,
                    sub_genres: Vec::new(),
                    language: lang.as_ref().map(|l| l.language.as_str().to_string()),
                    language_source: lang.as_ref().map(|l| l.source.to_string()),
                    updated_at: now,
                };
                store
                    .upsert_track_classification(&cls)
                    .map_err(|e| ServiceError::Storage(e.to_string()))?;
            }
        }
        Ok(())
    }

    fn set_progress(
        &self,
        state: ClapJobState,
        processed: usize,
        total: usize,
        skipped: usize,
        last_error: Option<String>,
    ) {
        let mut st = self.status.write();
        st.state = state;
        st.processed = processed;
        st.total = total;
        st.skipped = skipped;
        st.last_error = last_error;
    }
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}
