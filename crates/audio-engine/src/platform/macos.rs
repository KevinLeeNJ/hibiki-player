mod exclusive;

use crate::{
    gain::GainRamp,
    model::{AudioError, OutputBackend},
    output::{
        callback_latency_secs, classify_stream_error, decoded_buffer_frames, render,
        select_output_config, Clock, Frame, StreamErrorAction,
    },
};
use cpal::{
    traits::{DeviceTrait, HostTrait, StreamTrait},
    FromSample, Sample, SizedSample,
};
use ringbuf::{traits::Split, HeapCons, HeapProd, HeapRb};
use std::sync::{atomic::Ordering, Arc};

pub(super) fn audio_host() -> Result<cpal::Host, cpal::Error> {
    cpal::host_from_id(cpal::HostId::CoreAudio)
}

pub(crate) struct MacosOutput {
    _stream: cpal::Stream,
    _hog: Option<exclusive::HogGuard>,
    backend: OutputBackend,
}

impl MacosOutput {
    pub fn open(
        device_id: Option<&str>,
        sample_rate: Option<u32>,
        exclusive: bool,
        clock: Arc<Clock>,
    ) -> Result<(Self, HeapProd<Frame>, u32), AudioError> {
        let device = if exclusive {
            pinned_output_device(device_id)?
        } else {
            crate::platform::output_device(device_id)?
        };
        let (supported, hog, backend) = if exclusive {
            let requested = sample_rate.ok_or_else(|| {
                AudioError("Exclusive output requires the decoded source sample rate".into())
            })?;
            let audio_device_id = exclusive::find_audio_device_id(device.id()?.id())?;
            let hog = exclusive::HogGuard::acquire(audio_device_id)?;
            let ranges = exclusive::available_nominal_rates(audio_device_id)?;
            let negotiated =
                exclusive::negotiate_exclusive_rate(requested, &ranges).ok_or_else(|| {
                    AudioError(format!(
                        "No supported exclusive sample rate for {requested} Hz"
                    ))
                })?;
            if negotiated != requested {
                eprintln!(
                    "CoreAudio negotiated exclusive sample rate {requested} -> {negotiated} Hz"
                );
            }
            let supported = select_output_config(device.supported_output_configs()?, negotiated)
                .ok_or_else(|| {
                    AudioError("Selected sample rate is unsupported by the output device".into())
                })?;
            (supported, Some(hog), OutputBackend::CoreAudioExclusive)
        } else {
            if let Ok(id) = device.id() {
                if let Ok(audio_device_id) = exclusive::find_audio_device_id(id.id()) {
                    exclusive::ensure_not_hogged(audio_device_id)?;
                }
            }
            let supported = match sample_rate {
                None => device.default_output_config()?,
                Some(rate) => select_output_config(device.supported_output_configs()?, rate)
                    .ok_or_else(|| {
                        AudioError(
                            "Selected sample rate is unsupported by the output device".into(),
                        )
                    })?,
            };
            (supported, None, OutputBackend::CoreAudioShared)
        };

        let rate = supported.sample_rate();
        let (producer, consumer) = HeapRb::new(decoded_buffer_frames(rate)).split();
        let config = supported.config();
        let stream = match supported.sample_format() {
            cpal::SampleFormat::F32 => build::<f32>(&device, config, consumer, clock, exclusive),
            cpal::SampleFormat::I16 => build::<i16>(&device, config, consumer, clock, exclusive),
            cpal::SampleFormat::U16 => build::<u16>(&device, config, consumer, clock, exclusive),
            cpal::SampleFormat::I32 => build::<i32>(&device, config, consumer, clock, exclusive),
            _ => return Err(AudioError("Unsupported output sample format".into())),
        }?;
        stream.play()?;
        Ok((
            Self {
                _stream: stream,
                _hog: hog,
                backend,
            },
            producer,
            rate,
        ))
    }

    pub fn backend(&self) -> OutputBackend {
        self.backend
    }
}

fn pinned_output_device(device_id: Option<&str>) -> Result<cpal::Device, AudioError> {
    let target = crate::platform::output_device(device_id)?;
    let target_id = target.id()?;
    let host = audio_host()?;
    for candidate in host.output_devices()? {
        if candidate.id().ok().as_ref() == Some(&target_id) {
            return Ok(candidate);
        }
    }
    Ok(target)
}

fn build<T: SizedSample + FromSample<f32>>(
    device: &cpal::Device,
    config: cpal::StreamConfig,
    mut consumer: HeapCons<Frame>,
    clock: Arc<Clock>,
    record_visualizer: bool,
) -> Result<cpal::Stream, cpal::Error>
where
    f32: FromSample<T>,
{
    let channels = usize::from(config.channels);
    let rate = config.sample_rate;
    let mut gain = GainRamp::default();
    let mut tap_buf = if record_visualizer {
        vec![0.0_f32; 16_384]
    } else {
        Vec::new()
    };
    let failure = clock.clone();
    device.build_output_stream(
        config,
        move |data: &mut [T], info| {
            let timestamp = info.timestamp();
            let first_frame_latency = timestamp
                .playback
                .duration_since(timestamp.callback)
                .as_secs_f64();
            let frames = data.len() / channels;
            let latency = callback_latency_secs(first_frame_latency, frames, rate);
            clock.latency.store(latency.to_bits(), Ordering::Relaxed);
            render(data, channels, rate, &mut consumer, &clock, &mut gain);
            if record_visualizer && !clock.paused.load(Ordering::Relaxed) {
                let stereo_len = (frames * 2).min(tap_buf.len());
                for (frame_idx, chunk) in
                    data.chunks_exact(channels).take(stereo_len / 2).enumerate()
                {
                    let left = f32::from_sample(chunk[0]);
                    let right = if channels > 1 {
                        f32::from_sample(chunk[1])
                    } else {
                        left
                    };
                    tap_buf[frame_idx * 2] = left;
                    tap_buf[frame_idx * 2 + 1] = right;
                }
                clock.visualizer.record(
                    clock.generation.load(Ordering::Acquire),
                    rate,
                    &tap_buf[..stereo_len],
                );
            }
        },
        move |error| match classify_stream_error(error.kind()) {
            StreamErrorAction::CountXrun => failure.record_xrun(),
            StreamErrorAction::RouteChanged => {
                failure.route_changed.store(true, Ordering::Release);
            }
            StreamErrorAction::Fail => {
                failure.failed.store(true, Ordering::Release);
            }
            StreamErrorAction::Ignore => {}
        },
        None,
    )
}
