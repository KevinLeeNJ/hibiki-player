use crate::error::{ServiceError, ServiceResult};
use crate::recommendation::clap::preprocess::LogMelSpectrogram;
use music_local_store::l2_normalize;
use std::path::Path;
use std::sync::Arc;

pub const CLAP_EMBED_DIM: usize = 512;

/// Abstraction over CLAP audio encoders (ONNX Runtime when linked, deterministic acoustic
/// projection fallback otherwise).
pub trait ClapEncoder: Send + Sync {
    fn embed(&self, mel: &LogMelSpectrogram) -> ServiceResult<Vec<f32>>;
    fn dim(&self) -> usize;
    fn backend_name(&self) -> &'static str;
    fn instrumental_probability(&self, _mel: &LogMelSpectrogram) -> Option<f32> {
        None
    }
}

/// Deterministic, pure-Rust 512-dim acoustic projection fallback built from Log-Mel band
/// statistics (mean, std, temporal delta energy) projected into an L2-normalized embedding.
/// Used whenever the optional `ort` ONNX Runtime library is not compiled/present.
#[derive(Clone, Debug, Default)]
pub struct AcousticProjectionEncoder;

impl AcousticProjectionEncoder {
    pub fn new() -> Self {
        Self
    }
}

impl ClapEncoder for AcousticProjectionEncoder {
    fn embed(&self, mel: &LogMelSpectrogram) -> ServiceResult<Vec<f32>> {
        if mel.frames == 0 || mel.bins == 0 {
            return Err(ServiceError::InvalidRequest("empty spectrogram".into()));
        }
        let bins = mel.bins;
        let frames = mel.frames as f32;
        let mut mean = vec![0.0_f32; bins];
        let mut sq = vec![0.0_f32; bins];
        let mut delta_abs = vec![0.0_f32; bins];

        for t in 0..mel.frames {
            let f = mel.frame(t);
            for b in 0..bins {
                mean[b] += f[b];
                sq[b] += f[b] * f[b];
                if t > 0 {
                    delta_abs[b] += (f[b] - mel.frame(t - 1)[b]).abs();
                }
            }
        }
        let inv_f = 1.0 / frames;
        let mut features = Vec::with_capacity(bins * 4);
        let mut global_mean = 0.0_f32;
        for b in 0..bins {
            let m = mean[b] * inv_f;
            let var = (sq[b] * inv_f - m * m).max(0.0);
            let std = var.sqrt();
            let d = if mel.frames > 1 {
                delta_abs[b] / ((mel.frames - 1) as f32)
            } else {
                0.0
            };
            global_mean += m;
            features.push(m);
            features.push(std);
            features.push(d);
            features.push(m * std);
        }
        global_mean /= bins as f32;
        for (i, val) in features.iter_mut().enumerate().take(bins) {
            *val -= global_mean;
            let _ = i;
        }

        // Fixed deterministic projection from 256 acoustic descriptors to 512 dims.
        let mut out = vec![0.0_f32; CLAP_EMBED_DIM];
        let feat_len = features.len();
        for (o_idx, slot) in out.iter_mut().enumerate() {
            let mut acc = 0.0_f32;
            for (f_idx, &fv) in features.iter().enumerate() {
                let angle = ((o_idx * 131 + f_idx * 17) as f32) * 0.013_7;
                acc += fv * angle.sin();
            }
            *slot = acc / (feat_len as f32).sqrt();
        }
        l2_normalize(&out)
            .ok_or_else(|| ServiceError::Other("failed to normalize embedding".into()))
    }

    fn dim(&self) -> usize {
        CLAP_EMBED_DIM
    }

    fn backend_name(&self) -> &'static str {
        "acoustic_projection_fallback"
    }

    fn instrumental_probability(&self, _mel: &LogMelSpectrogram) -> Option<f32> {
        None
    }
}

/// Constructs the active `ClapEncoder`.
///
/// When `model_path` points to a downloaded CLAP `.onnx` file and ONNX Runtime loads cleanly,
/// returns `OnnxClapEncoder` (`onnx_runtime`). Otherwise falls back gracefully to
/// `AcousticProjectionEncoder` (`acoustic_projection_fallback`).
pub fn default_encoder(model_path: Option<&Path>) -> Arc<dyn ClapEncoder> {
    if let Some(path) = model_path.filter(|p| p.is_file()) {
        let sibling_rt = path
            .parent()
            .map(|dir| dir.join(super::bundle_spec::platform_ort_dylib_filename()))
            .filter(|p| p.is_file());
        if let Ok(onnx) =
            super::onnx_encoder::OnnxClapEncoder::from_file(path, sibling_rt.as_deref())
        {
            return Arc::new(onnx);
        }
    }
    Arc::new(AcousticProjectionEncoder::new())
}
