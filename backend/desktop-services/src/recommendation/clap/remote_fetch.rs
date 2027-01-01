use super::preprocess::{
    compute_log_mel, resample_to_48k_mono, LogMelSpectrogram, CLAP_TARGET_SAMPLE_RATE,
};
use super::{ClapExtractor, ClapJobState, ClapJobStatus};
use crate::cover_cache::{apply_proxy_config, ProxyConfig};
use crate::error::{ServiceError, ServiceResult};
use crate::recommendation::index::VectorIndex;
use music_local_store::{RemoteTrackRecord, Store};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::Cursor;
use std::sync::atomic::Ordering;
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::DecoderOptions;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;
use tokio::sync::Semaphore;
use tokio::task::JoinSet;

pub const CLIP_MAX_BYTES: usize = 64 * 1024;
pub const CLIP_MAX_SECS: f64 = 5.5;
pub const FALLBACK_RANGE_HEADER: &str = "bytes=0-524287";
pub const FALLBACK_STREAM_MAX_BYTES: usize = 512 * 1024;
pub const CONCAT_MIN_SECS: f64 = 10.0;
pub const CONCAT_MAX_SECS: f64 = 10.5;
pub const REMOTE_CONCURRENCY: usize = 2;
const REMOTE_FETCH_TIMEOUT: Duration = Duration::from_secs(15);

fn transcode_semaphore() -> &'static Arc<Semaphore> {
    static SEM: OnceLock<Arc<Semaphore>> = OnceLock::new();
    SEM.get_or_init(|| Arc::new(Semaphore::new(1)))
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteTrackAnalyzeInput {
    pub track_id: String,
    pub title: String,
    #[serde(default)]
    pub artist_id: String,
    #[serde(default)]
    pub artist_name: String,
    #[serde(default)]
    pub album_id: String,
    #[serde(default)]
    pub album_name: String,
    #[serde(default)]
    pub genres: Vec<String>,
    #[serde(default)]
    pub duration_ms: i64,
    #[serde(default)]
    pub bpm: Option<i64>,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub rating: Option<i64>,
    #[serde(default)]
    pub play_count: i64,
    #[serde(default)]
    pub last_played_at: Option<i64>,
    #[serde(default)]
    pub fingerprint: String,
    #[serde(default)]
    pub clip_urls: Vec<String>,
    #[serde(default)]
    pub fallback_stream_url: Option<String>,
    #[serde(default)]
    pub headers: HashMap<String, String>,
}

impl RemoteTrackAnalyzeInput {
    pub fn to_remote_track_record(&self, library_id: &str, updated_at: i64) -> RemoteTrackRecord {
        RemoteTrackRecord {
            library_id: library_id.to_string(),
            id: self.track_id.clone(),
            title: self.title.clone(),
            artist_id: self.artist_id.clone(),
            artist_name: self.artist_name.clone(),
            album_id: self.album_id.clone(),
            album_name: self.album_name.clone(),
            genres: self.genres.clone(),
            duration_ms: self.duration_ms,
            bpm: self.bpm,
            favorite: self.favorite,
            rating: self.rating,
            play_count: self.play_count,
            last_played_at: self.last_played_at,
            fingerprint: self.fingerprint.clone(),
            updated_at,
        }
    }
}

pub fn build_remote_http_client() -> ServiceResult<reqwest::Client> {
    build_remote_http_client_with_proxy(&ProxyConfig::default())
}

pub fn build_remote_http_client_with_proxy(proxy: &ProxyConfig) -> ServiceResult<reqwest::Client> {
    let builder = reqwest::Client::builder()
        .timeout(REMOTE_FETCH_TIMEOUT)
        .tcp_nodelay(true);
    let builder = apply_proxy_config(builder, proxy).map_err(ServiceError::InvalidRequest)?;
    builder
        .build()
        .map_err(|e| ServiceError::Other(format!("http client init failed: {e}")))
}

async fn fetch_bytes_limited(
    client: &reqwest::Client,
    url: &str,
    headers: &HashMap<String, String>,
    range: Option<&str>,
    max_bytes: usize,
) -> ServiceResult<Vec<u8>> {
    let mut req = client.get(url);
    for (k, v) in headers {
        req = req.header(k, v);
    }
    if let Some(r) = range {
        req = req.header(reqwest::header::RANGE, r);
    }
    let mut resp = req
        .send()
        .await
        .map_err(|e| ServiceError::Other(format!("remote fetch failed: {e}")))?;
    if !resp.status().is_success() {
        return Err(ServiceError::Other(format!(
            "remote fetch HTTP {}",
            resp.status()
        )));
    }
    let mut buf = Vec::with_capacity(max_bytes.min(64 * 1024));
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| ServiceError::Other(format!("remote stream read failed: {e}")))?
    {
        let remaining = max_bytes.saturating_sub(buf.len());
        if remaining == 0 {
            break;
        }
        let take = chunk.len().min(remaining);
        buf.extend_from_slice(&chunk[..take]);
        if buf.len() >= max_bytes {
            break;
        }
    }
    if buf.is_empty() {
        return Err(ServiceError::Other("remote audio response is empty".into()));
    }
    Ok(buf)
}

fn extension_hint_from_url(url: &str) -> Option<String> {
    let parsed = url::Url::parse(url).ok()?;
    let segment = parsed.path_segments()?.next_back()?;
    let ext = segment.rsplit('.').next()?.to_ascii_lowercase();
    match ext.as_str() {
        "mp3" | "ogg" | "opus" | "flac" | "wav" | "m4a" | "aac" | "webm" => Some(ext),
        _ => None,
    }
}

/// Decodes up to `max_secs` of mono f32 PCM from an in-memory audio buffer.
pub fn decode_pcm_from_bytes(
    bytes: Vec<u8>,
    ext_hint: Option<&str>,
    max_secs: f64,
) -> ServiceResult<(Vec<f32>, u32)> {
    let mss = MediaSourceStream::new(Box::new(Cursor::new(bytes)), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = ext_hint {
        hint.with_extension(ext);
    }
    let probed = symphonia::default::get_probe()
        .format(
            &hint,
            mss,
            &FormatOptions::default(),
            &MetadataOptions::default(),
        )
        .map_err(|e| ServiceError::Other(format!("clip probe failed: {e}")))?;
    let mut format = probed.format;
    let track = format
        .default_track()
        .ok_or_else(|| ServiceError::NotFound("no default audio track in clip".into()))?;
    let track_id = track.id;
    let sample_rate = track
        .codec_params
        .sample_rate
        .ok_or_else(|| ServiceError::Other("missing sample rate in clip".into()))?;
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| ServiceError::Other(format!("clip decoder init failed: {e}")))?;
    let max_samples = (max_secs * f64::from(sample_rate)) as usize;
    let mono = read_mono_packets(&mut *format, &mut *decoder, track_id, max_samples);
    if mono.is_empty() {
        return Err(ServiceError::Other("decoded clip is empty".into()));
    }
    Ok((mono, sample_rate))
}

fn read_mono_packets(
    format: &mut dyn symphonia::core::formats::FormatReader,
    decoder: &mut dyn symphonia::core::codecs::Decoder,
    track_id: u32,
    max_samples: usize,
) -> Vec<f32> {
    let mut mono = Vec::with_capacity(max_samples.min(CLAP_TARGET_SAMPLE_RATE as usize * 12));
    while mono.len() < max_samples {
        let Ok(packet) = format.next_packet() else {
            break;
        };
        if packet.track_id() != track_id {
            continue;
        }
        let Ok(decoded) = decoder.decode(&packet) else {
            continue;
        };
        let spec = *decoded.spec();
        let channels = spec.channels.count().max(1);
        let mut buf = SampleBuffer::<f32>::new(decoded.capacity() as u64, spec);
        buf.copy_interleaved_ref(decoded);
        for frame in buf.samples().chunks_exact(channels) {
            mono.push(frame.iter().copied().sum::<f32>() / (channels as f32));
            if mono.len() >= max_samples {
                break;
            }
        }
    }
    mono
}

/// Concatenates 48kHz mono clips into a 10.0s..10.5s buffer and computes Log-Mel.
pub fn assemble_clips_to_log_mel(clips_48k: &[Vec<f32>]) -> ServiceResult<LogMelSpectrogram> {
    let min_samples = (CONCAT_MIN_SECS * f64::from(CLAP_TARGET_SAMPLE_RATE)) as usize;
    let max_samples = (CONCAT_MAX_SECS * f64::from(CLAP_TARGET_SAMPLE_RATE)) as usize;
    let mut combined = Vec::with_capacity(min_samples);
    for clip in clips_48k {
        let remaining = max_samples.saturating_sub(combined.len());
        if remaining == 0 {
            break;
        }
        let take = clip.len().min(remaining);
        combined.extend_from_slice(&clip[..take]);
    }
    if combined.is_empty() {
        return Err(ServiceError::Other("no audio samples to assemble".into()));
    }
    if combined.len() < min_samples {
        let orig_len = combined.len();
        while combined.len() < min_samples {
            let copy_len = (min_samples - combined.len()).min(orig_len);
            combined.extend_from_within(0..copy_len);
        }
    }
    Ok(compute_log_mel(&combined))
}

/// Concatenates raw mono clips (at `src_rate`) and resamples to 48kHz CLAP Log-Mel.
fn assemble_raw_clips_to_mel(
    clips: &[Vec<f32>],
    src_rate: u32,
) -> ServiceResult<LogMelSpectrogram> {
    let min_samples = (CONCAT_MIN_SECS * f64::from(src_rate)) as usize;
    let max_samples = (CONCAT_MAX_SECS * f64::from(src_rate)) as usize;
    let mut combined = Vec::with_capacity(min_samples);
    for clip in clips {
        let remaining = max_samples.saturating_sub(combined.len());
        if remaining == 0 {
            break;
        }
        let take = clip.len().min(remaining);
        combined.extend_from_slice(&clip[..take]);
    }
    if combined.is_empty() {
        return Err(ServiceError::Other("no audio samples to assemble".into()));
    }
    if combined.len() < min_samples {
        let orig_len = combined.len();
        while combined.len() < min_samples {
            let copy_len = (min_samples - combined.len()).min(orig_len);
            combined.extend_from_within(0..copy_len);
        }
    }
    let mono_48k = resample_to_48k_mono(&combined, src_rate)?;
    Ok(compute_log_mel(&mono_48k))
}

async fn fetch_and_decode_raw_clip(
    client: &reqwest::Client,
    url: &str,
    headers: &HashMap<String, String>,
    range: Option<&str>,
    max_bytes: usize,
    max_secs: f64,
) -> ServiceResult<(Vec<f32>, u32)> {
    let bytes = fetch_bytes_limited(client, url, headers, range, max_bytes).await?;
    let ext = extension_hint_from_url(url);
    tokio::task::spawn_blocking(move || decode_pcm_from_bytes(bytes, ext.as_deref(), max_secs))
        .await
        .map_err(|e| ServiceError::Other(format!("clip decode task failed: {e}")))?
}

async fn fetch_fallback_raw_stream(
    client: &reqwest::Client,
    url: &str,
    headers: &HashMap<String, String>,
) -> ServiceResult<(Vec<f32>, u32)> {
    match fetch_and_decode_raw_clip(
        client,
        url,
        headers,
        Some(FALLBACK_RANGE_HEADER),
        FALLBACK_STREAM_MAX_BYTES,
        CONCAT_MAX_SECS,
    )
    .await
    {
        Ok(pcm) => Ok(pcm),
        Err(_) => {
            fetch_and_decode_raw_clip(
                client,
                url,
                headers,
                None,
                FALLBACK_STREAM_MAX_BYTES,
                CONCAT_MAX_SECS,
            )
            .await
        }
    }
}

/// Fetches raw audio via HTTP Range first (zero server-side ffmpeg transcode),
/// falling back to sequential transcoded `clip_urls` guarded by a global 1-slot semaphore.
pub async fn fetch_remote_track_mel(
    client: &reqwest::Client,
    input: &RemoteTrackAnalyzeInput,
) -> ServiceResult<LogMelSpectrogram> {
    let mut last_err: Option<ServiceError> = None;
    if let Some(url) = input
        .fallback_stream_url
        .as_deref()
        .filter(|u| !u.trim().is_empty())
    {
        match fetch_fallback_raw_stream(client, url, &input.headers).await {
            Ok((pcm, sr)) => {
                return tokio::task::spawn_blocking(move || assemble_raw_clips_to_mel(&[pcm], sr))
                    .await
                    .map_err(|e| ServiceError::Other(format!("mel feature task failed: {e}")))?;
            }
            Err(err) => last_err = Some(err),
        }
    }

    let urls: Vec<&String> = input.clip_urls.iter().take(2).collect();
    if urls.is_empty() {
        return Err(last_err.unwrap_or_else(|| {
            ServiceError::InvalidRequest("remote track has no fallbackStreamUrl or clipUrls".into())
        }));
    }

    // Strictly serialize transcode fallback across the whole app (at most 1 ffmpeg on server).
    let _permit = transcode_semaphore()
        .acquire()
        .await
        .map_err(|_| ServiceError::Other("transcode limiter closed".into()))?;
    let mut clips: Vec<Vec<f32>> = Vec::with_capacity(2);
    let mut target_sr: Option<u32> = None;
    for url in urls {
        match fetch_and_decode_raw_clip(
            client,
            url,
            &input.headers,
            None,
            CLIP_MAX_BYTES,
            CLIP_MAX_SECS,
        )
        .await
        {
            Ok((pcm, sr)) => {
                if let Some(first_sr) = target_sr {
                    if sr != first_sr {
                        if let Ok(resampled) = super::preprocess::resample_mono(&pcm, sr, first_sr)
                        {
                            clips.push(resampled);
                        }
                        continue;
                    }
                } else {
                    target_sr = Some(sr);
                }
                clips.push(pcm);
            }
            Err(err) => last_err = Some(err),
        }
    }
    if !clips.is_empty() {
        let sr = target_sr.unwrap_or(CLAP_TARGET_SAMPLE_RATE);
        return tokio::task::spawn_blocking(move || assemble_raw_clips_to_mel(&clips, sr))
            .await
            .map_err(|e| ServiceError::Other(format!("mel feature task failed: {e}")))?;
    }
    Err(last_err.unwrap_or_else(|| ServiceError::Other("remote audio fetch failed".into())))
}

impl ClapExtractor {
    async fn analyze_remote_one(
        &self,
        store: &Arc<Mutex<Option<Store>>>,
        library_id: &str,
        input: &RemoteTrackAnalyzeInput,
        client: &reqwest::Client,
    ) -> ServiceResult<()> {
        let mel = fetch_remote_track_mel(client, input).await?;
        let encoder = Arc::clone(&self.encoder);
        let raw_vec = tokio::task::spawn_blocking(move || encoder.embed(&mel))
            .await
            .map_err(|e| ServiceError::Other(format!("encode task failed: {e}")))??;

        let mut guard = store.lock();
        let db = guard
            .as_mut()
            .ok_or_else(|| ServiceError::Storage("store is closed".into()))?;
        self.persist_track_embedding(
            db,
            library_id,
            &input.track_id,
            &input.fingerprint,
            &raw_vec,
        )
    }

    /// Extracts a single remote track without clobbering any running batch job status.
    /// Returns `Ok(false)` if an embedding with the same non-empty fingerprint already exists.
    pub async fn extract_remote_track(
        &self,
        store: &Arc<Mutex<Option<Store>>>,
        library_id: &str,
        input: &RemoteTrackAnalyzeInput,
        target_index: &VectorIndex,
        client: &reqwest::Client,
    ) -> ServiceResult<bool> {
        if !input.fingerprint.is_empty() {
            let existing = {
                let guard = store.lock();
                guard
                    .as_ref()
                    .and_then(|db| {
                        db.get_track_embedding(library_id, &input.track_id, &self.model_version)
                            .ok()
                    })
                    .flatten()
            };
            if existing.is_some_and(|e| e.file_fingerprint == input.fingerprint) {
                return Ok(false);
            }
        }
        self.analyze_remote_one(store, library_id, input, client)
            .await?;
        let guard = store.lock();
        if let Some(db) = guard.as_ref() {
            let _ = target_index.load_track_embeddings(db, library_id, &self.model_version);
        }
        Ok(true)
    }

    /// Extracts a batch of remote tracks with bounded concurrency, fingerprint idempotency,
    /// failed-track cooldown skipping, and pause/cancel support.
    pub async fn extract_remote_batch(
        &self,
        store: Arc<Mutex<Option<Store>>>,
        library_id: &str,
        tracks: &[RemoteTrackAnalyzeInput],
        target_index: &VectorIndex,
    ) -> ServiceResult<ClapJobStatus> {
        self.extract_remote_batch_with_client(
            store,
            library_id,
            tracks,
            target_index,
            build_remote_http_client()?,
        )
        .await
    }

    pub async fn extract_remote_batch_with_client(
        &self,
        store: Arc<Mutex<Option<Store>>>,
        library_id: &str,
        tracks: &[RemoteTrackAnalyzeInput],
        target_index: &VectorIndex,
        client: reqwest::Client,
    ) -> ServiceResult<ClapJobStatus> {
        self.pause_flag.store(false, Ordering::SeqCst);
        self.cancel_flag.store(false, Ordering::SeqCst);
        let existing = self.load_fingerprints(&store, library_id)?;
        let (total, mut processed, mut skipped, mut failed) =
            (tracks.len(), 0usize, 0usize, 0usize);
        let mut last_error = None;
        self.set_progress(ClapJobState::Running, 0, total, 0, 0, None);

        let sem = Arc::new(Semaphore::new(REMOTE_CONCURRENCY));
        let mut join_set: JoinSet<(String, String, ServiceResult<()>)> = JoinSet::new();
        for track in tracks {
            if self.cancel_flag.load(Ordering::SeqCst) || self.pause_flag.load(Ordering::SeqCst) {
                break;
            }
            if !track.fingerprint.is_empty()
                && existing.get(&track.track_id) == Some(&track.fingerprint)
            {
                skipped += 1;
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
            if self.is_failed_fingerprint(library_id, &track.track_id, &track.fingerprint) {
                failed += 1;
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
            while join_set.len() >= REMOTE_CONCURRENCY {
                if let Some(res) = join_set.join_next().await {
                    self.record_batch_outcome(
                        library_id,
                        res,
                        &mut processed,
                        total,
                        skipped,
                        &mut failed,
                        &mut last_error,
                    );
                }
            }
            let Ok(permit) = Arc::clone(&sem).acquire_owned().await else {
                break;
            };
            self.spawn_remote_job(&mut join_set, permit, &store, library_id, track, &client);
        }
        while let Some(res) = join_set.join_next().await {
            self.record_batch_outcome(
                library_id,
                res,
                &mut processed,
                total,
                skipped,
                &mut failed,
                &mut last_error,
            );
        }
        Ok(self.finish_remote_batch(
            &store,
            library_id,
            target_index,
            processed,
            total,
            skipped,
            failed,
            last_error,
        ))
    }

    fn load_fingerprints(
        &self,
        store: &Arc<Mutex<Option<Store>>>,
        library_id: &str,
    ) -> ServiceResult<HashMap<String, String>> {
        let guard = store.lock();
        let db = guard
            .as_ref()
            .ok_or_else(|| ServiceError::Storage("store is closed".into()))?;
        db.track_embedding_fingerprints(library_id, &self.model_version)
            .map_err(|e| ServiceError::Storage(e.to_string()))
    }

    fn spawn_remote_job(
        &self,
        join_set: &mut JoinSet<(String, String, ServiceResult<()>)>,
        permit: tokio::sync::OwnedSemaphorePermit,
        store: &Arc<Mutex<Option<Store>>>,
        library_id: &str,
        track: &RemoteTrackAnalyzeInput,
        client: &reqwest::Client,
    ) {
        let (this, store_c, lib_c, track_c, client_c) = (
            self.clone(),
            Arc::clone(store),
            library_id.to_string(),
            track.clone(),
            client.clone(),
        );
        join_set.spawn(async move {
            let _permit = permit;
            let id = track_c.track_id.clone();
            let fp = track_c.fingerprint.clone();
            let res = this
                .analyze_remote_one(&store_c, &lib_c, &track_c, &client_c)
                .await;
            (id, fp, res)
        });
    }

    #[allow(clippy::too_many_arguments)]
    fn finish_remote_batch(
        &self,
        store: &Arc<Mutex<Option<Store>>>,
        library_id: &str,
        target_index: &VectorIndex,
        processed: usize,
        total: usize,
        skipped: usize,
        failed: usize,
        last_error: Option<String>,
    ) -> ClapJobStatus {
        if let Some(db) = store.lock().as_ref() {
            let _ = target_index.load_track_embeddings(db, library_id, &self.model_version);
        }
        let final_state = if self.cancel_flag.load(Ordering::SeqCst) {
            ClapJobState::Idle
        } else if self.pause_flag.load(Ordering::SeqCst) {
            ClapJobState::Paused
        } else {
            ClapJobState::Completed
        };
        self.set_progress(final_state, processed, total, skipped, failed, last_error);
        self.status()
    }

    #[allow(clippy::too_many_arguments)]
    fn record_batch_outcome(
        &self,
        library_id: &str,
        joined: Result<(String, String, ServiceResult<()>), tokio::task::JoinError>,
        processed: &mut usize,
        total: usize,
        skipped: usize,
        failed: &mut usize,
        last_error: &mut Option<String>,
    ) {
        match joined {
            Ok((_, _, Ok(()))) => {
                *processed += 1;
            }
            Ok((tid, fp, Err(err))) => {
                *failed += 1;
                self.record_failed_fingerprint(library_id, &tid, &fp);
                *last_error = Some(format!("{tid}: {err}"));
            }
            Err(err) => {
                *failed += 1;
                *last_error = Some(format!("task join error: {err}"));
            }
        }
        self.set_progress(
            ClapJobState::Running,
            *processed,
            total,
            skipped,
            *failed,
            last_error.clone(),
        );
    }
}
