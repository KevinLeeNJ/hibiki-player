mod consumer_slot;
mod exclusive;
mod hal;
mod route_monitor;

use self::consumer_slot::ConsumerSlot;
use crate::{
    gain::GainRamp,
    model::{AudioError, OutputBackend},
    output::{
        callback_latency_secs, classify_stream_error, render, select_output_config, Clock,
        StreamErrorAction,
    },
    pcm_buffer::{decoded_buffer_frames, pcm_channel, PcmProducer},
};
use cpal::{
    traits::{DeviceTrait, HostTrait, StreamTrait},
    BufferSize, FromSample, Sample, SizedSample, SupportedBufferSize,
};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};

const EXCLUSIVE_RATE_LOCK_TIMEOUT: Duration = Duration::from_millis(1500);
const QOS_CLASS_USER_INITIATED: u32 = 0x19;

extern "C" {
    fn pthread_set_qos_class_self_np(qos_class: u32, relative_priority: i32) -> i32;
}

pub(super) fn audio_host() -> Result<cpal::Host, cpal::Error> {
    cpal::host_from_id(cpal::HostId::CoreAudio)
}

/// Hint Apple Silicon's scheduler to keep the audio decode/resample thread on P-cores
/// without elevating it to real-time priority (which would compete with `coreaudiod`).
pub(crate) fn configure_decode_thread_priority() {
    let status = unsafe { pthread_set_qos_class_self_np(QOS_CLASS_USER_INITIATED, 0) };
    if status != 0 {
        eprintln!("macOS decode thread QoS hint unavailable (errno {status})");
    }
}

pub(crate) struct MacosOutput {
    // Drop route monitor first so releasing hog mode never triggers a spurious route change.
    _route_monitor: Option<route_monitor::DefaultOutputMonitor>,
    stream: cpal::Stream,
    _hog: Option<exclusive::HogGuard>,
    clock: Arc<Clock>,
    consumer: Arc<ConsumerSlot>,
    playing: bool,
    backend: OutputBackend,
}

impl MacosOutput {
    pub fn open(
        device_id: Option<&str>,
        sample_rate: Option<u32>,
        exclusive: bool,
        start_playing: bool,
        clock: Arc<Clock>,
        output_id: u64,
    ) -> Result<(Self, PcmProducer, u32), AudioError> {
        if exclusive && crate::platform::explicit_device_id(device_id).is_none() {
            return Err(AudioError(
                "Exclusive output on macOS requires selecting a specific output device".into(),
            ));
        }
        let initial_devices = if crate::platform::explicit_device_id(device_id).is_none() {
            hal::all_device_ids()
        } else {
            Vec::new()
        };
        let route_switched = Arc::new(AtomicBool::new(false));
        let device = if exclusive {
            pinned_output_device(device_id)?
        } else {
            shared_output_device(device_id)?
        };
        let (supported, hog, audio_device_id, backend) = if exclusive {
            let requested = sample_rate.ok_or_else(|| {
                AudioError("Exclusive output requires the decoded source sample rate".into())
            })?;
            let audio_device_id = hal::find_audio_device_id(device.id()?.id())?;
            let hog = exclusive::HogGuard::acquire(
                audio_device_id,
                Arc::clone(&clock),
                Arc::clone(&route_switched),
            )?;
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
            (
                supported,
                Some(hog),
                Some(audio_device_id),
                OutputBackend::CoreAudioExclusive,
            )
        } else {
            let audio_device_id = device
                .id()
                .ok()
                .and_then(|id| hal::find_audio_device_id(id.id()).ok());
            if let Some(audio_device_id) = audio_device_id {
                exclusive::ensure_not_hogged(audio_device_id)?;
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
            (
                supported,
                None,
                audio_device_id,
                OutputBackend::CoreAudioShared,
            )
        };

        let rate = supported.sample_rate();
        let buffer_range = audio_device_id
            .and_then(hal::buffer_frame_size_range)
            .or_else(|| match supported.buffer_size() {
                SupportedBufferSize::Range { min, max } => Some((*min, *max)),
                SupportedBufferSize::Unknown => None,
            });
        let target_frames = hal::target_buffer_frames(rate, buffer_range);
        let mut config = supported.config();
        config.buffer_size = BufferSize::Fixed(target_frames);

        let (producer, stream, consumer) = open_stream_with_fallback(
            &device,
            supported.sample_format(),
            config,
            Arc::clone(&clock),
            output_id,
        )?;
        if exclusive {
            if let Some(audio_device_id) = audio_device_id {
                hal::wait_for_nominal_sample_rate(
                    audio_device_id,
                    rate,
                    EXCLUSIVE_RATE_LOCK_TIMEOUT,
                )?;
            }
        }
        let actual_frames = audio_device_id
            .and_then(hal::current_buffer_frame_size)
            .unwrap_or(target_frames);
        clock
            .endpoint_buffer_frames
            .store(actual_frames, Ordering::Relaxed);
        if start_playing {
            clock.stream_resumed.store(true, Ordering::Release);
            clock.paused_silent.store(false, Ordering::Release);
            stream.play()?;
        }
        let route_monitor = if crate::platform::explicit_device_id(device_id).is_none() {
            audio_device_id.and_then(|id| {
                route_monitor::DefaultOutputMonitor::start(
                    id,
                    exclusive,
                    initial_devices,
                    Arc::clone(&clock),
                    Arc::clone(&route_switched),
                )
            })
        } else {
            None
        };
        Ok((
            Self {
                _route_monitor: route_monitor,
                stream,
                _hog: hog,
                clock,
                consumer,
                playing: start_playing,
                backend,
            },
            producer,
            rate,
        ))
    }

    pub fn backend(&self) -> OutputBackend {
        self.backend
    }

    pub fn is_playing(&self) -> bool {
        self.playing
    }

    pub fn play(&mut self) -> Result<(), AudioError> {
        if !self.playing {
            self.clock.stream_resumed.store(true, Ordering::Release);
            self.clock.paused_silent.store(false, Ordering::Release);
            self.stream.play()?;
            self.playing = true;
        }
        Ok(())
    }

    pub fn pause(&mut self) -> Result<(), AudioError> {
        if self.playing {
            self.stream.pause()?;
            self.playing = false;
        }
        Ok(())
    }

    pub fn discard_stale_if_paused(&self, generation: u64) {
        if !self.playing && self.consumer.try_discard_stale(generation) > 0 {
            self.clock.producer_signal.notify();
        }
    }
}

fn open_stream_with_fallback(
    device: &cpal::Device,
    sample_format: cpal::SampleFormat,
    config: cpal::StreamConfig,
    clock: Arc<Clock>,
    output_id: u64,
) -> Result<(PcmProducer, cpal::Stream, Arc<ConsumerSlot>), AudioError> {
    let rate = config.sample_rate;
    let (producer, consumer) = pcm_channel(
        decoded_buffer_frames(rate),
        Arc::clone(&clock.producer_signal),
        output_id,
    );
    let slot = Arc::new(ConsumerSlot::new(consumer));
    match build_for_format(
        device,
        sample_format,
        config,
        Arc::clone(&slot),
        clock.clone(),
    ) {
        Ok(stream) => Ok((producer, stream, slot)),
        Err(fixed_err) if matches!(config.buffer_size, BufferSize::Fixed(_)) => {
            eprintln!(
                "CoreAudio fixed buffer size unavailable ({fixed_err}); falling back to device default"
            );
            let mut fallback = config;
            fallback.buffer_size = BufferSize::Default;
            let (producer, consumer) = pcm_channel(
                decoded_buffer_frames(rate),
                Arc::clone(&clock.producer_signal),
                output_id,
            );
            let slot = Arc::new(ConsumerSlot::new(consumer));
            let stream =
                build_for_format(device, sample_format, fallback, Arc::clone(&slot), clock)?;
            Ok((producer, stream, slot))
        }
        Err(error) => Err(error),
    }
}

fn build_for_format(
    device: &cpal::Device,
    sample_format: cpal::SampleFormat,
    config: cpal::StreamConfig,
    consumer: Arc<ConsumerSlot>,
    clock: Arc<Clock>,
) -> Result<cpal::Stream, AudioError> {
    let stream = match sample_format {
        cpal::SampleFormat::F32 => build::<f32>(device, config, consumer, clock),
        cpal::SampleFormat::I16 => build::<i16>(device, config, consumer, clock),
        cpal::SampleFormat::U16 => build::<u16>(device, config, consumer, clock),
        cpal::SampleFormat::I32 => build::<i32>(device, config, consumer, clock),
        _ => return Err(AudioError("Unsupported output sample format".into())),
    }?;
    Ok(stream)
}

fn shared_output_device(device_id: Option<&str>) -> Result<cpal::Device, AudioError> {
    // When transitioning from exclusive (hog) mode back to shared "default" on a Mac with a
    // single output device, CoreAudio can transiently report `kAudioObjectUnknown` ('!obj')
    // before restoring the system default output device.
    let mut last_error = None;
    for attempt in 0..10 {
        match crate::platform::output_device(device_id).and_then(|target| {
            target.id()?;
            Ok(target)
        }) {
            Ok(target) => return Ok(target),
            Err(error) => {
                last_error = Some(error);
                if attempt < 9 {
                    std::thread::sleep(Duration::from_millis(50));
                }
            }
        }
    }
    Err(last_error.unwrap_or_else(|| AudioError("No default output device".into())))
}

fn pinned_output_device(device_id: Option<&str>) -> Result<cpal::Device, AudioError> {
    let host = audio_host()?;
    // CoreAudio can transiently report `kAudioObjectUnknown` (OSStatus '!obj') for the default
    // output device right after releasing hog mode or switching nominal sample rates.
    let mut last_error = None;
    for attempt in 0..10 {
        match crate::platform::output_device(device_id).and_then(|target| {
            let target_id = target.id()?;
            Ok((target, target_id))
        }) {
            Ok((target, target_id)) => {
                if let Ok(devices) = host.output_devices() {
                    for candidate in devices {
                        if candidate.id().ok().as_ref() == Some(&target_id) {
                            return Ok(candidate);
                        }
                    }
                }
                return Ok(target);
            }
            Err(error) => {
                last_error = Some(error);
                if attempt < 9 {
                    std::thread::sleep(Duration::from_millis(50));
                }
            }
        }
    }
    Err(last_error.unwrap_or_else(|| AudioError("No default output device".into())))
}

fn build<T: SizedSample + FromSample<f32>>(
    device: &cpal::Device,
    config: cpal::StreamConfig,
    consumer: Arc<ConsumerSlot>,
    clock: Arc<Clock>,
) -> Result<cpal::Stream, cpal::Error>
where
    f32: FromSample<T>,
{
    let channels = usize::from(config.channels);
    let rate = config.sample_rate;
    let mut gain = GainRamp::default();
    let mut tap_buf = vec![0.0_f32; 16_384];
    let mut last_callback: Option<Instant> = None;
    let failure = clock.clone();
    device.build_output_stream(
        config,
        move |data: &mut [T], info| {
            let now = Instant::now();
            if clock.stream_resumed.swap(false, Ordering::AcqRel) {
                last_callback = Some(now);
            } else if let Some(previous) = last_callback.replace(now) {
                clock
                    .record_callback_gap(now.saturating_duration_since(previous).as_micros() as u64);
            }
            let timestamp = info.timestamp();
            let first_frame_latency = timestamp
                .playback
                .duration_since(timestamp.callback)
                .as_secs_f64();
            let frames = data.len() / channels;
            if frames > 0 && clock.endpoint_buffer_frames.load(Ordering::Relaxed) == 0 {
                clock
                    .endpoint_buffer_frames
                    .store(frames as u32, Ordering::Relaxed);
            }
            let latency = callback_latency_secs(first_frame_latency, frames, rate);
            clock.latency.store(latency.to_bits(), Ordering::Relaxed);
            if !consumer.try_render(|c| render(data, channels, rate, c, &clock, &mut gain)) {
                data.fill(T::from_sample(0.0));
            }
            if clock.visualizer.is_active() && !clock.paused.load(Ordering::Relaxed) {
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
        Some(EXCLUSIVE_RATE_LOCK_TIMEOUT),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decode_thread_qos_hint_succeeds_on_macos() {
        let status = unsafe { pthread_set_qos_class_self_np(QOS_CLASS_USER_INITIATED, 0) };
        assert_eq!(status, 0);
    }

    #[test]
    fn exclusive_mode_on_macos_rejects_default_device() {
        for default_id in [None, Some(""), Some("default"), Some("auto")] {
            let result =
                MacosOutput::open(default_id, Some(48_000), true, false, Arc::default(), 1);
            let error = result.err().expect("default device should be rejected");
            assert!(error.0.contains("specific output device"));
        }
    }
}
