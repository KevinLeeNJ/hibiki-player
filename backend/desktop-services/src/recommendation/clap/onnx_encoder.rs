use crate::error::{ServiceError, ServiceResult};
use crate::recommendation::clap::encoder::{ClapEncoder, CLAP_EMBED_DIM};
use crate::recommendation::clap::preprocess::LogMelSpectrogram;
use music_local_store::l2_normalize;
use ort::environment::Environment;
use ort::session::Session;
use ort::value::Tensor;
use parking_lot::Mutex;
use std::path::{Path, PathBuf};

const DEFAULT_CLAP_FRAMES: usize = 1001;
const INTRA_THREADS: usize = 2;

static ORT_ENV: Mutex<Option<Environment>> = Mutex::new(None);

/// ONNX Runtime-backed CLAP audio encoder (`ort` dynamic loading).
pub struct OnnxClapEncoder {
    session: Mutex<Session>,
    input_name: String,
    input_rank: usize,
    fixed_frames: Option<usize>,
    embed_dim: usize,
}

impl OnnxClapEncoder {
    /// Loads a CLAP ONNX audio encoder from `model_path`.
    ///
    /// If `dylib_path` is provided, ONNX Runtime is dynamically initialized from that shared
    /// library; otherwise `ORT_DYLIB_PATH` or standard OS library search paths are used.
    pub fn from_file(model_path: &Path, dylib_path: Option<&Path>) -> ServiceResult<Self> {
        if !model_path.is_file() {
            return Err(ServiceError::InvalidRequest(format!(
                "CLAP ONNX model not found: {}",
                model_path.display()
            )));
        }
        let env = init_ort_runtime(dylib_path)?;
        let session = Session::builder(&env)
            .map_err(|e| ServiceError::Other(format!("ort session builder failed: {e}")))?
            .with_intra_threads(INTRA_THREADS)
            .map_err(|e| ServiceError::Other(format!("ort thread config failed: {e}")))?
            .commit_from_file(model_path)
            .map_err(|e| ServiceError::Other(format!("ort load model failed: {e}")))?;

        let (input_name, input_rank, fixed_frames) = inspect_input_spec(&session);
        let embed_dim = inspect_output_dim(&session).unwrap_or(CLAP_EMBED_DIM);

        Ok(Self {
            session: Mutex::new(session),
            input_name,
            input_rank,
            fixed_frames,
            embed_dim,
        })
    }
}

impl ClapEncoder for OnnxClapEncoder {
    fn embed(&self, mel: &LogMelSpectrogram) -> ServiceResult<Vec<f32>> {
        if mel.frames == 0 || mel.bins == 0 {
            return Err(ServiceError::InvalidRequest("empty spectrogram".into()));
        }
        let target_frames = self
            .fixed_frames
            .unwrap_or(mel.frames.min(DEFAULT_CLAP_FRAMES));
        let (shape, data) = prepare_mel_tensor_data(mel, self.input_rank, target_frames);
        let input_tensor = Tensor::from_array((shape, data))
            .map_err(|e| ServiceError::Other(format!("ort tensor creation failed: {e}")))?;

        let mut session = self.session.lock();
        let outputs = session
            .run(ort::inputs![self.input_name.as_str() => input_tensor])
            .map_err(|e| ServiceError::Other(format!("ort inference failed: {e}")))?;
        if outputs.len() == 0 {
            return Err(ServiceError::Other(
                "ort session returned no outputs".into(),
            ));
        }
        let (_out_shape, slice) = outputs[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| ServiceError::Other(format!("ort extract f32 tensor failed: {e}")))?;
        let take = slice.len().min(self.embed_dim);
        if take == 0 {
            return Err(ServiceError::Other("ort output embedding is empty".into()));
        }
        l2_normalize(&slice[..take])
            .ok_or_else(|| ServiceError::Other("ort returned zero-norm embedding".into()))
    }

    fn dim(&self) -> usize {
        self.embed_dim
    }

    fn backend_name(&self) -> &'static str {
        "onnx_runtime"
    }
}

pub(crate) fn init_ort_runtime(dylib_path: Option<&Path>) -> ServiceResult<Environment> {
    let mut guard = ORT_ENV.lock();
    if let Some(env) = guard.as_ref() {
        return Ok(env.clone());
    }
    // Under `load-dynamic`, calling `ort::init().build()` without an existing shared library
    // panics inside `ort` (which aborts in release builds). Require a verified dylib path first.
    let path = dylib_path
        .map(Path::to_path_buf)
        .filter(|p| p.is_file())
        .or_else(discover_ort_dylib)
        .ok_or_else(|| {
            ServiceError::Other(
                "ONNX Runtime shared library not found; using acoustic fallback".into(),
            )
        })?;
    let builder = ort::init_from(&path).map_err(|e| {
        ServiceError::Other(format!(
            "ort dynamic init from {} failed: {e}",
            path.display()
        ))
    })?;
    let env = builder
        .build()
        .map_err(|e| ServiceError::Other(format!("ort environment build failed: {e}")))?;
    *guard = Some(env.clone());
    Ok(env)
}

pub fn discover_ort_dylib() -> Option<PathBuf> {
    if let Ok(env_path) = std::env::var("ORT_DYLIB_PATH") {
        let p = PathBuf::from(env_path.trim());
        if p.is_file() {
            return Some(p);
        }
    }
    #[cfg(target_os = "macos")]
    let candidates = [
        "/opt/homebrew/lib/libonnxruntime.dylib",
        "/usr/local/lib/libonnxruntime.dylib",
    ];
    #[cfg(target_os = "linux")]
    let candidates = [
        "/usr/lib/libonnxruntime.so",
        "/usr/local/lib/libonnxruntime.so",
    ];
    #[cfg(target_os = "windows")]
    let candidates: [&str; 0] = [];

    candidates
        .into_iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
}

fn inspect_input_spec(session: &Session) -> (String, usize, Option<usize>) {
    let Some(first) = session.inputs().first() else {
        return ("input_features".to_string(), 4, None);
    };
    let name = first.name().to_string();
    let Some(shape) = first.dtype().tensor_shape() else {
        return (name, 4, None);
    };
    let rank = shape.len();
    let fixed_frames = match rank {
        4 => usize::try_from(shape[2]).ok().filter(|&n| n > 0),
        3 => usize::try_from(shape[1]).ok().filter(|&n| n > 0),
        _ => None,
    };
    (name, rank, fixed_frames)
}

fn inspect_output_dim(session: &Session) -> Option<usize> {
    let first = session.outputs().first()?;
    let shape = first.dtype().tensor_shape()?;
    let last = *shape.last()?;
    usize::try_from(last).ok().filter(|&n| n > 0)
}

/// Formats a `LogMelSpectrogram` into a contiguous `(shape, data)` pair for 3D (`[1, T, M]`)
/// or 4D (`[1, 1, T, M]`) CLAP ONNX inputs, zero-padding or center-truncating frames to `target_frames`.
pub(crate) fn prepare_mel_tensor_data(
    mel: &LogMelSpectrogram,
    rank: usize,
    target_frames: usize,
) -> (Vec<usize>, Vec<f32>) {
    let frames = target_frames.max(1);
    let bins = mel.bins.max(1);
    let mut data = vec![0.0_f32; frames * bins];
    let start_src = mel.frames.saturating_sub(frames) / 2;
    let copy_frames = mel.frames.min(frames);
    for t in 0..copy_frames {
        let src = mel.frame(start_src + t);
        let dst = &mut data[t * bins..(t + 1) * bins];
        dst.copy_from_slice(&src[..bins]);
    }
    let shape = if rank == 3 {
        vec![1, frames, bins]
    } else {
        vec![1, 1, frames, bins]
    };
    (shape, data)
}
