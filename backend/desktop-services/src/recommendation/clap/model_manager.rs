pub use super::bundle_spec::{
    platform_ort_dylib_filename, platform_runtime_spec, resolve_mirror_base, ClapBundleSpec,
    ClapModelSpec, ModelDownloadState, ModelDownloadStatus, CLAP_MODEL_FILENAME,
    DEFAULT_CLAP_MODEL_VERSION, GENRE_TABLE_FILENAME, HF_CHINA_MIRROR, HF_GLOBAL_MIRROR,
    STAGE_ERROR, STAGE_GENRE_TABLE, STAGE_IDLE, STAGE_MODEL, STAGE_READY, STAGE_RUNTIME,
    STAGE_VERIFYING,
};
use crate::error::{ServiceError, ServiceResult};
use parking_lot::RwLock;
use reqwest::header::RANGE;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tokio::fs::OpenOptions;
use tokio::io::AsyncWriteExt;

struct StreamProgress<'a> {
    part_path: &'a Path,
    stage: &'a str,
    base_bytes: u64,
    total: Option<u64>,
}

/// Manages on-demand CLAP ONNX model downloads with resume, cancel, SHA-256 check,
/// atomic rename, and deletion under `<user_data_dir>/models/clap/<version>/`.
#[derive(Clone)]
pub struct ClapModelManager {
    base_dir: PathBuf,
    client: reqwest::Client,
    cancel_flag: Arc<AtomicBool>,
    pause_flag: Arc<AtomicBool>,
    status: Arc<RwLock<ModelDownloadStatus>>,
}

impl ClapModelManager {
    pub fn new(user_data_dir: &Path, spec: &ClapModelSpec) -> Self {
        Self::with_subdir(user_data_dir, "clap", spec)
    }

    pub fn with_subdir(user_data_dir: &Path, subdir: &str, spec: &ClapModelSpec) -> Self {
        let base_dir = user_data_dir.join("models").join(subdir);
        let final_path = base_dir.join(&spec.version).join(&spec.filename);
        let ready = final_path.is_file();
        let bytes = ready
            .then(|| std::fs::metadata(&final_path).ok().map(|m| m.len()))
            .flatten()
            .unwrap_or(0);
        let (state, stage, total_bytes, model_path) = if ready {
            (
                ModelDownloadState::Ready,
                STAGE_READY,
                Some(bytes),
                Some(final_path),
            )
        } else {
            (
                ModelDownloadState::Missing,
                STAGE_IDLE,
                spec.expected_bytes,
                None,
            )
        };
        Self {
            base_dir,
            client: reqwest::Client::new(),
            cancel_flag: Arc::new(AtomicBool::new(false)),
            pause_flag: Arc::new(AtomicBool::new(false)),
            status: Arc::new(RwLock::new(ModelDownloadStatus {
                state,
                stage: stage.to_string(),
                version: spec.version.clone(),
                downloaded_bytes: bytes,
                total_bytes,
                model_path,
                last_error: None,
            })),
        }
    }

    pub fn model_dir(&self, version: &str) -> PathBuf {
        self.base_dir.join(version)
    }

    pub fn model_path(&self, spec: &ClapModelSpec) -> PathBuf {
        self.model_dir(&spec.version).join(&spec.filename)
    }

    pub fn genre_table_path(&self, version: &str) -> PathBuf {
        self.model_dir(version).join(GENRE_TABLE_FILENAME)
    }

    pub fn runtime_path(&self, version: &str) -> Option<PathBuf> {
        let candidate = self.model_dir(version).join(platform_ort_dylib_filename());
        candidate.is_file().then_some(candidate)
    }

    pub fn status(&self) -> ModelDownloadStatus {
        self.status.read().clone()
    }

    pub fn cancel(&self) {
        self.cancel_flag.store(true, Ordering::SeqCst);
    }

    pub fn pause(&self) {
        self.pause_flag.store(true, Ordering::SeqCst);
    }

    pub async fn download(&self, spec: &ClapModelSpec) -> ServiceResult<PathBuf> {
        self.cancel_flag.store(false, Ordering::SeqCst);
        self.pause_flag.store(false, Ordering::SeqCst);
        let (path, bytes) = self
            .download_artifact(spec, STAGE_MODEL, 0, spec.expected_bytes)
            .await?;
        self.mark_ready(path.clone(), bytes);
        Ok(path)
    }

    /// Synchronously marks the manager as `Downloading` before spawning an async download task
    /// so immediate status polls never miss the transition.
    pub fn mark_starting(&self, expected_bytes: Option<u64>) {
        self.cancel_flag.store(false, Ordering::SeqCst);
        self.pause_flag.store(false, Ordering::SeqCst);
        let mut st = self.status.write();
        st.state = ModelDownloadState::Downloading;
        st.stage = STAGE_MODEL.to_string();
        st.last_error = None;
        if st.total_bytes.is_none() {
            st.total_bytes = expected_bytes;
        }
    }

    pub async fn download_bundle(&self, spec: &ClapBundleSpec) -> ServiceResult<PathBuf> {
        let total_expected = spec.total_expected_bytes();
        self.mark_starting(total_expected);
        let (model_path, mut completed) = self
            .download_artifact(&spec.model, STAGE_MODEL, 0, total_expected)
            .await?;
        if let Some(ref rt_spec) = spec.runtime {
            let (_, rt_bytes) = self
                .download_runtime_artifact(rt_spec, completed, total_expected)
                .await?;
            completed += rt_bytes;
        }
        if let Ok((_, genre_bytes)) = self
            .download_optional_artifact(&spec.genre_table, STAGE_GENRE_TABLE, completed)
            .await
        {
            completed += genre_bytes;
        }
        self.mark_ready(model_path.clone(), completed);
        Ok(model_path)
    }

    async fn download_runtime_artifact(
        &self,
        spec: &ClapModelSpec,
        base_bytes: u64,
        bundle_total: Option<u64>,
    ) -> ServiceResult<(PathBuf, u64)> {
        let dir = self.model_dir(&spec.version);
        let final_dylib = dir.join(&spec.filename);
        if let Ok(meta) = tokio::fs::metadata(&final_dylib).await {
            if meta.is_file() && meta.len() > 0 {
                return Ok((final_dylib, meta.len()));
            }
        }
        let is_archive = spec.url.ends_with(".tgz") || spec.url.ends_with(".zip");
        if !is_archive {
            return self
                .download_artifact(spec, STAGE_RUNTIME, base_bytes, bundle_total)
                .await;
        }
        let archive_ext = if spec.url.ends_with(".zip") {
            "zip"
        } else {
            "tgz"
        };
        let archive_spec = ClapModelSpec {
            filename: format!("ort-runtime.{archive_ext}"),
            ..spec.clone()
        };
        let (archive_path, bytes) = self
            .download_artifact(&archive_spec, STAGE_RUNTIME, base_bytes, bundle_total)
            .await?;
        let dest = final_dylib.clone();
        let src = archive_path.clone();
        let extracted = tokio::task::spawn_blocking(move || {
            let res = super::runtime_extract::extract_ort_shared_library(&src, &dest);
            let _ = std::fs::remove_file(&src);
            res
        })
        .await
        .map_err(|e| self.fail_status(format!("runtime extract task failed: {e}")))?
        .map_err(|e| self.fail_status(e.to_string()))?;
        Ok((final_dylib, bytes.max(extracted)))
    }

    async fn download_optional_artifact(
        &self,
        spec: &ClapModelSpec,
        stage: &str,
        base_bytes: u64,
    ) -> ServiceResult<(PathBuf, u64)> {
        if self.cancel_flag.load(Ordering::SeqCst) || self.pause_flag.load(Ordering::SeqCst) {
            return Err(ServiceError::Other("download interrupted".into()));
        }
        let res = self.download_artifact(spec, stage, base_bytes, None).await;
        if res.is_err()
            && !self.cancel_flag.load(Ordering::SeqCst)
            && !self.pause_flag.load(Ordering::SeqCst)
        {
            self.status.write().last_error = None;
        }
        res
    }

    pub fn delete_model(&self, version: &str) -> ServiceResult<()> {
        validate_version_segment(version)?;
        self.cancel();
        let dir = self.model_dir(version);
        if dir.exists() {
            std::fs::remove_dir_all(&dir)?;
        }
        let mut st = self.status.write();
        st.state = ModelDownloadState::Missing;
        st.stage = STAGE_IDLE.to_string();
        st.downloaded_bytes = 0;
        st.total_bytes = None;
        st.model_path = None;
        st.last_error = None;
        Ok(())
    }

    async fn download_artifact(
        &self,
        spec: &ClapModelSpec,
        stage: &str,
        base_bytes: u64,
        bundle_total: Option<u64>,
    ) -> ServiceResult<(PathBuf, u64)> {
        let dir = self.model_dir(&spec.version);
        tokio::fs::create_dir_all(&dir).await?;
        let final_path = dir.join(&spec.filename);
        let part_path = dir.join(format!("{}.part", spec.filename));
        if let Ok(meta) = tokio::fs::metadata(&final_path).await {
            if meta.is_file() && meta.len() > 0 {
                return Ok((final_path, meta.len()));
            }
        }
        let existing_len = tokio::fs::metadata(&part_path)
            .await
            .map(|m| m.len())
            .unwrap_or(0);
        let response = self.send_range_request(&spec.url, existing_len).await?;
        let append = response.status() == reqwest::StatusCode::PARTIAL_CONTENT && existing_len > 0;
        let mut downloaded = if append { existing_len } else { 0 };
        let artifact_total = response
            .content_length()
            .map(|len| base_bytes + downloaded + len)
            .or_else(|| spec.expected_bytes.map(|b| base_bytes + b));
        let total = match (bundle_total, artifact_total) {
            (Some(b), Some(a)) => Some(b.max(a)),
            (Some(b), None) => Some(b),
            (None, a) => a,
        };
        self.update_status(
            ModelDownloadState::Downloading,
            stage,
            base_bytes + downloaded,
            total,
        );
        let progress = StreamProgress {
            part_path: &part_path,
            stage,
            base_bytes,
            total,
        };
        self.stream_to_part(response, &progress, append, &mut downloaded)
            .await?;
        let final_bytes = base_bytes + downloaded;
        self.update_status(
            ModelDownloadState::Downloading,
            STAGE_VERIFYING,
            final_bytes,
            total,
        );
        verify_sha256_file(&part_path, &spec.sha256)
            .await
            .map_err(|err| {
                let _ = std::fs::remove_file(&part_path);
                self.fail_status(err.to_string())
            })?;
        tokio::fs::rename(&part_path, &final_path).await?;
        Ok((final_path, downloaded))
    }

    async fn send_range_request(
        &self,
        url: &str,
        existing_len: u64,
    ) -> ServiceResult<reqwest::Response> {
        let mut req = self.client.get(url);
        if existing_len > 0 {
            req = req.header(RANGE, format!("bytes={existing_len}-"));
        }
        let response = req
            .send()
            .await
            .map_err(|e| self.fail_status(format!("download failed: {e}")))?;
        let status = response.status();
        if !status.is_success() && status != reqwest::StatusCode::PARTIAL_CONTENT {
            return Err(self.fail_status(format!("unexpected HTTP status {status}")));
        }
        Ok(response)
    }

    async fn stream_to_part(
        &self,
        mut response: reqwest::Response,
        progress: &StreamProgress<'_>,
        append: bool,
        downloaded: &mut u64,
    ) -> ServiceResult<()> {
        let mut file = open_part_file(progress.part_path, append).await?;
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|e| self.fail_status(format!("stream read error: {e}")))?
        {
            if self.cancel_flag.load(Ordering::SeqCst) {
                let _ = tokio::fs::remove_file(progress.part_path).await;
                self.update_status(ModelDownloadState::Missing, STAGE_IDLE, 0, progress.total);
                return Err(ServiceError::Other("model download cancelled".into()));
            }
            if self.pause_flag.load(Ordering::SeqCst) {
                file.flush().await?;
                let pos = progress.base_bytes + *downloaded;
                self.update_status(
                    ModelDownloadState::Paused,
                    progress.stage,
                    pos,
                    progress.total,
                );
                return Err(ServiceError::Other("model download paused".into()));
            }
            file.write_all(&chunk).await?;
            *downloaded += chunk.len() as u64;
            let pos = progress.base_bytes + *downloaded;
            self.update_status(
                ModelDownloadState::Downloading,
                progress.stage,
                pos,
                progress.total,
            );
        }
        file.flush().await?;
        Ok(())
    }

    fn mark_ready(&self, model_path: PathBuf, total_bytes: u64) {
        let mut st = self.status.write();
        st.state = ModelDownloadState::Ready;
        st.stage = STAGE_READY.to_string();
        st.downloaded_bytes = total_bytes;
        st.total_bytes = Some(total_bytes);
        st.model_path = Some(model_path);
        st.last_error = None;
    }

    fn update_status(
        &self,
        state: ModelDownloadState,
        stage: &str,
        downloaded: u64,
        total: Option<u64>,
    ) {
        let mut st = self.status.write();
        st.state = state;
        st.stage = stage.to_string();
        st.downloaded_bytes = downloaded;
        st.total_bytes = total;
        st.last_error = None;
    }

    fn fail_status(&self, msg: String) -> ServiceError {
        let mut st = self.status.write();
        st.state = ModelDownloadState::Error;
        st.stage = STAGE_ERROR.to_string();
        st.last_error = Some(msg.clone());
        ServiceError::Http(msg)
    }
}

fn validate_version_segment(version: &str) -> ServiceResult<()> {
    let trimmed = version.trim();
    if trimmed.is_empty()
        || trimmed.contains("..")
        || trimmed.contains('/')
        || trimmed.contains('\\')
    {
        return Err(ServiceError::InvalidRequest(format!(
            "invalid model version: {version}"
        )));
    }
    Ok(())
}

async fn open_part_file(path: &Path, append: bool) -> ServiceResult<tokio::fs::File> {
    let mut opts = OpenOptions::new();
    opts.create(true).write(true);
    if append {
        opts.append(true);
    } else {
        opts.truncate(true);
    }
    Ok(opts.open(path).await?)
}

pub async fn verify_sha256_file(path: &Path, expected_hex: &str) -> ServiceResult<()> {
    let expected = expected_hex.trim().to_ascii_lowercase();
    if expected.is_empty() {
        return Ok(());
    }
    let bytes = tokio::fs::read(path).await?;
    let actual = hex::encode(Sha256::digest(&bytes));
    if actual != expected {
        return Err(ServiceError::Other(format!(
            "SHA-256 mismatch: expected {expected}, got {actual}"
        )));
    }
    Ok(())
}

#[cfg(test)]
#[path = "model_manager_tests.rs"]
mod tests;
