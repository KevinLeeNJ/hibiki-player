use crate::error::{ServiceError, ServiceResult};
use rubato::{
    Resampler, SincFixedIn, SincInterpolationParameters, SincInterpolationType, WindowFunction,
};
use std::f32::consts::PI;
use std::fs::File;
use std::path::Path;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::DecoderOptions;
use symphonia::core::formats::{FormatOptions, SeekMode, SeekTo};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;
use symphonia::core::units::Time;

pub const CLAP_TARGET_SAMPLE_RATE: u32 = 48_000;
pub const CLAP_MEL_BINS: usize = 64;
pub const CLAP_FFT_SIZE: usize = 1024;
pub const CLAP_HOP_LENGTH: usize = 480;
pub const WINDOW_MIN_SECS: f64 = 10.0;
pub const WINDOW_MAX_SECS: f64 = 30.0;
pub const FULL_FILE_THRESHOLD_SECS: f64 = 40.0;
const RESAMPLE_BLOCK: usize = 1024;

#[derive(Clone, Debug)]
pub struct LogMelSpectrogram {
    pub frames: usize,
    pub bins: usize,
    pub data: Vec<f32>,
}

impl LogMelSpectrogram {
    pub fn frame(&self, index: usize) -> &[f32] {
        let start = index * self.bins;
        &self.data[start..start + self.bins]
    }
}

/// Decodes a representative 10-30s mono window using `symphonia`.
/// Files longer than 40s seek to the middle section to skip intros/silence.
pub fn decode_representative_window(path: &Path) -> ServiceResult<(Vec<f32>, u32)> {
    let file = File::open(path)?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
    let probed = symphonia::default::get_probe()
        .format(
            &hint,
            mss,
            &FormatOptions::default(),
            &MetadataOptions::default(),
        )
        .map_err(|e| ServiceError::Other(format!("audio probe failed: {e}")))?;
    let mut format = probed.format;
    let track = format
        .default_track()
        .ok_or_else(|| ServiceError::NotFound("no default audio track".into()))?;
    let track_id = track.id;
    let sample_rate = track
        .codec_params
        .sample_rate
        .ok_or_else(|| ServiceError::Other("missing sample rate".into()))?;
    let duration_secs = track
        .codec_params
        .n_frames
        .map(|n| n as f64 / f64::from(sample_rate))
        .unwrap_or(0.0);

    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| ServiceError::Other(format!("decoder init failed: {e}")))?;

    let target_secs = if duration_secs > FULL_FILE_THRESHOLD_SECS {
        let start = (duration_secs * 0.5 - WINDOW_MAX_SECS * 0.5).max(0.0);
        let _ = format.seek(
            SeekMode::Coarse,
            SeekTo::Time {
                time: Time::from(start),
                track_id: Some(track_id),
            },
        );
        WINDOW_MAX_SECS
    } else {
        WINDOW_MAX_SECS
    };
    let max_samples = (target_secs * f64::from(sample_rate)) as usize;
    let mut mono = Vec::with_capacity(max_samples.min(sample_rate as usize * 30));

    while mono.len() < max_samples {
        let packet = match format.next_packet() {
            Ok(pkt) => pkt,
            Err(_) => break,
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
            let avg = frame.iter().copied().sum::<f32>() / (channels as f32);
            mono.push(avg);
            if mono.len() >= max_samples {
                break;
            }
        }
    }
    if mono.is_empty() {
        return Err(ServiceError::Other("decoded audio window is empty".into()));
    }
    let min_samples = (WINDOW_MIN_SECS * f64::from(sample_rate)) as usize;
    if mono.len() < min_samples {
        let orig_len = mono.len();
        while mono.len() < min_samples {
            let copy_len = (min_samples - mono.len()).min(orig_len);
            mono.extend_from_within(0..copy_len);
        }
    }
    Ok((mono, sample_rate))
}

/// Resamples mono PCM audio from `src_rate` to `target_rate` using `rubato::SincFixedIn`.
pub(crate) fn resample_mono(
    samples: &[f32],
    src_rate: u32,
    target_rate: u32,
) -> ServiceResult<Vec<f32>> {
    if samples.is_empty() || src_rate == 0 || target_rate == 0 {
        return Err(ServiceError::InvalidRequest("invalid PCM buffer".into()));
    }
    if src_rate == target_rate {
        return Ok(samples.to_vec());
    }
    let ratio = f64::from(target_rate) / f64::from(src_rate);
    let params = SincInterpolationParameters {
        sinc_len: 64,
        f_cutoff: 0.95,
        oversampling_factor: 64,
        interpolation: SincInterpolationType::Linear,
        window: WindowFunction::BlackmanHarris2,
    };
    let mut resampler = SincFixedIn::<f32>::new(ratio, 1.0, params, RESAMPLE_BLOCK, 1)
        .map_err(|e| ServiceError::Other(format!("resampler init failed: {e}")))?;
    let mut output = Vec::with_capacity(((samples.len() as f64) * ratio) as usize + RESAMPLE_BLOCK);
    let mut chunk_buf = vec![0.0_f32; RESAMPLE_BLOCK];
    for chunk in samples.chunks(RESAMPLE_BLOCK) {
        chunk_buf[..chunk.len()].copy_from_slice(chunk);
        if chunk.len() < RESAMPLE_BLOCK {
            chunk_buf[chunk.len()..].fill(0.0);
        }
        let res = resampler
            .process(&[&chunk_buf[..]], None)
            .map_err(|e| ServiceError::Other(format!("resample failed: {e}")))?;
        if let Some(ch0) = res.first() {
            output.extend_from_slice(ch0);
        }
    }
    Ok(output)
}

/// Resamples mono PCM audio to 48kHz using `rubato::SincFixedIn`.
pub fn resample_to_48k_mono(samples: &[f32], src_rate: u32) -> ServiceResult<Vec<f32>> {
    resample_mono(samples, src_rate, CLAP_TARGET_SAMPLE_RATE)
}

/// Computes a Log-Mel spectrogram (`CLAP_MEL_BINS` = 64, FFT = 1024, hop = 480).
pub fn compute_log_mel(mono_48k: &[f32]) -> LogMelSpectrogram {
    let n_fft = CLAP_FFT_SIZE;
    let bins = CLAP_MEL_BINS;
    let hop = CLAP_HOP_LENGTH;
    if mono_48k.len() < n_fft {
        return LogMelSpectrogram {
            frames: 0,
            bins,
            data: Vec::new(),
        };
    }
    let window = hann_window(n_fft);
    let filterbank = mel_filterbank(n_fft / 2 + 1, bins, CLAP_TARGET_SAMPLE_RATE as f32);
    let num_frames = (mono_48k.len() - n_fft) / hop + 1;
    let mut data = Vec::with_capacity(num_frames * bins);
    let mut re = vec![0.0_f32; n_fft];
    let mut im = vec![0.0_f32; n_fft];
    let mut power = vec![0.0_f32; n_fft / 2 + 1];

    for frame_idx in 0..num_frames {
        let start = frame_idx * hop;
        for i in 0..n_fft {
            re[i] = mono_48k[start + i] * window[i];
            im[i] = 0.0;
        }
        fft_in_place(&mut re, &mut im);
        for (p, (&r, &m)) in power.iter_mut().zip(re.iter().zip(im.iter())) {
            *p = r * r + m * m;
        }
        for filter in &filterbank {
            let energy: f32 = filter.iter().map(|&(k, w)| power[k] * w).sum();
            data.push(energy.max(1e-10).ln());
        }
    }
    LogMelSpectrogram {
        frames: num_frames,
        bins,
        data,
    }
}

pub fn preprocess_audio_file(path: &Path) -> ServiceResult<LogMelSpectrogram> {
    let (mono, src_rate) = decode_representative_window(path)?;
    let mono_48k = resample_to_48k_mono(&mono, src_rate)?;
    Ok(compute_log_mel(&mono_48k))
}

pub(crate) fn hann_window(n: usize) -> Vec<f32> {
    (0..n)
        .map(|i| 0.5 * (1.0 - (2.0 * PI * (i as f32) / ((n - 1) as f32)).cos()))
        .collect()
}

fn hz_to_mel(hz: f32) -> f32 {
    2595.0 * (1.0 + hz / 700.0).log10()
}

fn mel_to_hz(mel: f32) -> f32 {
    700.0 * (10.0_f32.powf(mel / 2595.0) - 1.0)
}

fn mel_filterbank(n_freqs: usize, n_mels: usize, sample_rate: f32) -> Vec<Vec<(usize, f32)>> {
    let f_min = 50.0_f32;
    let f_max = (sample_rate * 0.5).min(14_000.0);
    let m_min = hz_to_mel(f_min);
    let m_max = hz_to_mel(f_max);
    let points: Vec<f32> = (0..(n_mels + 2))
        .map(|i| {
            let hz = mel_to_hz(m_min + (m_max - m_min) * (i as f32) / ((n_mels + 1) as f32));
            hz * ((CLAP_FFT_SIZE as f32) / sample_rate)
        })
        .collect();

    let mut bank = Vec::with_capacity(n_mels);
    for m in 0..n_mels {
        let left = points[m];
        let center = points[m + 1];
        let right = points[m + 2];
        let mut weights = Vec::new();
        for k in 0..n_freqs {
            let kf = k as f32;
            let w = if kf >= left && kf <= center && center > left {
                (kf - left) / (center - left)
            } else if kf > center && kf <= right && right > center {
                (right - kf) / (right - center)
            } else {
                0.0
            };
            if w > 0.0 {
                weights.push((k, w));
            }
        }
        bank.push(weights);
    }
    bank
}

pub(crate) fn fft_in_place(re: &mut [f32], im: &mut [f32]) {
    let n = re.len();
    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2usize;
    while len <= n {
        let ang = -2.0 * PI / (len as f32);
        let wlen_re = ang.cos();
        let wlen_im = ang.sin();
        let half = len / 2;
        for start in (0..n).step_by(len) {
            let (mut wr, mut wi) = (1.0_f32, 0.0_f32);
            for k in 0..half {
                let u_re = re[start + k];
                let u_im = im[start + k];
                let vr = re[start + k + half] * wr - im[start + k + half] * wi;
                let vi = re[start + k + half] * wi + im[start + k + half] * wr;
                re[start + k] = u_re + vr;
                im[start + k] = u_im + vi;
                re[start + k + half] = u_re - vr;
                im[start + k + half] = u_im - vi;
                let nwr = wr * wlen_re - wi * wlen_im;
                wi = wr * wlen_im + wi * wlen_re;
                wr = nwr;
            }
        }
        len <<= 1;
    }
}
