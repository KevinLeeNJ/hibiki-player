use crate::recommendation::clap::onnx_encoder::discover_ort_dylib;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

pub const STAGE_IDLE: &str = "idle";
pub const STAGE_MODEL: &str = "model";
pub const STAGE_GENRE_TABLE: &str = "genre_table";
pub const STAGE_RUNTIME: &str = "runtime";
pub const STAGE_VERIFYING: &str = "verifying";
pub const STAGE_READY: &str = "ready";
pub const STAGE_ERROR: &str = "error";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ModelDownloadState {
    Missing,
    Downloading,
    Paused,
    Ready,
    Error,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelDownloadStatus {
    pub state: ModelDownloadState,
    pub stage: String,
    pub version: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub model_path: Option<PathBuf>,
    pub last_error: Option<String>,
}

pub const DEFAULT_CLAP_MODEL_VERSION: &str = "clap-htsat-v1";
pub const HF_GLOBAL_MIRROR: &str = "https://huggingface.co";
pub const HF_CHINA_MIRROR: &str = "https://hf-mirror.com";
pub const CLAP_MODEL_FILENAME: &str = "model.onnx";
pub const CLAP_MODEL_EXPECTED_BYTES: u64 = 34_301_667;
pub const GENRE_TABLE_FILENAME: &str = "genre_table.json";
const ORT_RUNTIME_VERSION: &str = "1.20.1";
const ORT_GITHUB_RELEASE_BASE: &str = "https://github.com/microsoft/onnxruntime/releases/download";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClapModelSpec {
    pub version: String,
    pub filename: String,
    pub url: String,
    pub sha256: String,
    pub expected_bytes: Option<u64>,
}

/// Complete downloadable CLAP bundle: encoder ONNX model, static genre text table,
/// and an optional platform ONNX Runtime shared library when none is discovered locally.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClapBundleSpec {
    pub version: String,
    pub model: ClapModelSpec,
    pub genre_table: ClapModelSpec,
    pub runtime: Option<ClapModelSpec>,
}

impl ClapBundleSpec {
    pub fn for_region(region_preset: Option<&str>, custom_mirror: Option<&str>) -> Self {
        Self::build(region_preset, custom_mirror, discover_ort_dylib().is_none())
    }

    pub fn build(
        region_preset: Option<&str>,
        custom_mirror: Option<&str>,
        include_runtime: bool,
    ) -> Self {
        let base = resolve_mirror_base(region_preset, custom_mirror);
        let version = DEFAULT_CLAP_MODEL_VERSION.to_string();
        let model = ClapModelSpec {
            version: version.clone(),
            filename: CLAP_MODEL_FILENAME.to_string(),
            url: format!(
                "{base}/Xenova/clap-htsat-unfused/resolve/main/onnx/audio_model_quantized.onnx"
            ),
            sha256: String::new(),
            expected_bytes: Some(CLAP_MODEL_EXPECTED_BYTES),
        };
        let genre_table = ClapModelSpec {
            version: version.clone(),
            filename: GENRE_TABLE_FILENAME.to_string(),
            url: format!("{base}/Xenova/clap-htsat-unfused/resolve/main/onnx/genre_table.json"),
            sha256: String::new(),
            expected_bytes: None,
        };
        let runtime = include_runtime.then(|| platform_runtime_spec(&version));
        Self {
            version,
            model,
            genre_table,
            runtime,
        }
    }

    pub fn total_expected_bytes(&self) -> Option<u64> {
        let model_bytes = self.model.expected_bytes?;
        let rt_bytes = self
            .runtime
            .as_ref()
            .and_then(|r| r.expected_bytes)
            .unwrap_or(0);
        Some(model_bytes + rt_bytes)
    }
}

pub fn platform_runtime_spec(version: &str) -> ClapModelSpec {
    let (archive_name, expected_bytes) = platform_ort_archive_spec();
    ClapModelSpec {
        version: version.to_string(),
        filename: platform_ort_dylib_filename().to_string(),
        url: format!("{ORT_GITHUB_RELEASE_BASE}/v{ORT_RUNTIME_VERSION}/{archive_name}"),
        sha256: String::new(),
        expected_bytes,
    }
}

pub fn platform_ort_archive_spec() -> (String, Option<u64>) {
    let v = ORT_RUNTIME_VERSION;
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => (format!("onnxruntime-osx-arm64-{v}.tgz"), Some(7_878_242)),
        ("macos", _) => (format!("onnxruntime-osx-x86_64-{v}.tgz"), None),
        ("windows", "aarch64") => (format!("onnxruntime-win-arm64-{v}.zip"), None),
        ("windows", _) => (format!("onnxruntime-win-x64-{v}.zip"), Some(65_585_496)),
        ("linux", "aarch64") => (format!("onnxruntime-linux-aarch64-{v}.tgz"), None),
        _ => (format!("onnxruntime-linux-x64-{v}.tgz"), None),
    }
}

pub fn resolve_mirror_base(region_preset: Option<&str>, custom_mirror: Option<&str>) -> String {
    if let Some(custom) = custom_mirror.map(str::trim).filter(|s| !s.is_empty()) {
        return custom.trim_end_matches('/').to_string();
    }
    if region_preset.map(str::trim) == Some("china") {
        HF_CHINA_MIRROR.to_string()
    } else {
        HF_GLOBAL_MIRROR.to_string()
    }
}

pub fn platform_ort_dylib_filename() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        "libonnxruntime.dylib"
    }
    #[cfg(target_os = "windows")]
    {
        "onnxruntime.dll"
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        "libonnxruntime.so"
    }
}
