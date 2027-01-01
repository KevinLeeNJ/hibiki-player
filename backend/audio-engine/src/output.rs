#[cfg(not(any(target_os = "windows", target_os = "macos")))]
use crate::pcm_buffer::{decoded_buffer_frames, pcm_channel};
use crate::{
    gain::GainRamp,
    model::AudioError,
    pcm_buffer::{PcmConsumer, PcmProducer, PcmSignal},
};
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
use cpal::traits::{DeviceTrait, StreamTrait};
use cpal::{FromSample, SizedSample};
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc,
};

const RENDER_CHUNK_FRAMES: usize = 256;

#[derive(Default)]
pub struct Clock {
    pub generation: AtomicU64,
    pub position: AtomicU64,
    pub paused: AtomicBool,
    pub paused_silent: AtomicBool,
    #[cfg(target_os = "macos")]
    pub stream_resumed: AtomicBool,
    pub gain: AtomicU64,
    pub consumed: AtomicU64,
    pub produced: AtomicU64,
    pub fade: AtomicBool,
    pub starved: AtomicBool,
    pub underruns: AtomicU64,
    pub endpoint_buffer_empty: AtomicU64,
    pub low_endpoint_padding: AtomicU64,
    pub max_callback_gap_us: AtomicU64,
    pub recoveries: AtomicU64,
    #[cfg(any(target_os = "windows", target_os = "macos"))]
    pub endpoint_buffer_frames: std::sync::atomic::AtomicU32,
    pub failed: AtomicBool,
    pub route_changed: AtomicBool,
    pub latency: AtomicU64,
    pub finished: AtomicBool,
    pub started: AtomicBool,
    pub producer_signal: Arc<PcmSignal>,
    #[cfg(any(target_os = "windows", target_os = "macos"))]
    pub visualizer: crate::visualizer::VisualizerTap,
}

pub struct Output {
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    _stream: cpal::Stream,
    #[cfg(target_os = "windows")]
    stream: crate::platform::WindowsOutput,
    #[cfg(target_os = "macos")]
    stream: crate::platform::MacosOutput,
    pub clock: Arc<Clock>,
    pub rate: u32,
}

impl Clock {
    #[cfg(target_os = "windows")]
    pub(crate) fn record_endpoint_padding(&self, padding: usize, low_threshold: usize) {
        if self.started.load(Ordering::Acquire)
            && !self.paused.load(Ordering::Relaxed)
            && !self.finished.load(Ordering::Acquire)
        {
            if padding == 0 {
                self.endpoint_buffer_empty.fetch_add(1, Ordering::Relaxed);
            } else if padding < low_threshold {
                self.low_endpoint_padding.fetch_add(1, Ordering::Relaxed);
            }
        }
    }

    #[cfg(any(target_os = "windows", target_os = "macos"))]
    pub(crate) fn record_callback_gap(&self, gap_us: u64) {
        if self.started.load(Ordering::Acquire)
            && !self.paused.load(Ordering::Relaxed)
            && !self.finished.load(Ordering::Acquire)
        {
            self.max_callback_gap_us
                .fetch_max(gap_us, Ordering::Relaxed);
        }
    }

    #[cfg(any(test, not(target_os = "windows")))]
    pub(crate) fn record_xrun(&self) {
        if self.started.load(Ordering::Acquire)
            && !self.paused.load(Ordering::Relaxed)
            && !self.finished.load(Ordering::Acquire)
        {
            self.underruns.fetch_add(1, Ordering::Relaxed);
        }
    }

    pub fn begin(&self, generation: u64, position: f64) {
        self.generation.store(generation, Ordering::Release);
        self.position.store(position.to_bits(), Ordering::Release);
        self.consumed.store(0, Ordering::Release);
        self.produced.store(0, Ordering::Release);
        self.finished.store(false, Ordering::Release);
        self.started.store(false, Ordering::Release);
        self.starved.store(false, Ordering::Release);
        self.producer_signal.notify();
    }

    fn record_callback(&self, generation: u64, underrun: bool) {
        if generation != self.generation.load(Ordering::Acquire) {
            return;
        }
        if underrun
            && self.started.load(Ordering::Relaxed)
            && !self.finished.load(Ordering::Acquire)
        {
            self.underruns.fetch_add(1, Ordering::Relaxed);
        }
        self.starved.store(underrun, Ordering::Release);
    }
}

impl Output {
    #[cfg(target_os = "windows")]
    pub fn open(
        device_id: Option<&str>,
        sample_rate: Option<u32>,
        exclusive: bool,
        _start_playing: bool,
        clock: Arc<Clock>,
        output_id: u64,
    ) -> Result<(Self, PcmProducer), AudioError> {
        clock.endpoint_buffer_frames.store(0, Ordering::Relaxed);
        let (stream, producer, rate) = crate::platform::WindowsOutput::open(
            device_id,
            sample_rate,
            exclusive,
            clock.clone(),
            output_id,
        )?;
        Ok((
            Self {
                stream,
                clock,
                rate,
            },
            producer,
        ))
    }

    #[cfg(target_os = "macos")]
    pub fn open(
        device_id: Option<&str>,
        sample_rate: Option<u32>,
        exclusive: bool,
        start_playing: bool,
        clock: Arc<Clock>,
        output_id: u64,
    ) -> Result<(Self, PcmProducer), AudioError> {
        clock.endpoint_buffer_frames.store(0, Ordering::Relaxed);
        let (stream, producer, rate) = crate::platform::MacosOutput::open(
            device_id,
            sample_rate,
            exclusive,
            start_playing,
            clock.clone(),
            output_id,
        )?;
        Ok((
            Self {
                stream,
                clock,
                rate,
            },
            producer,
        ))
    }

    pub fn supports_idle_suspend(&self) -> bool {
        cfg!(target_os = "macos")
    }

    pub fn is_running(&self) -> bool {
        #[cfg(target_os = "macos")]
        {
            self.stream.is_playing()
        }
        #[cfg(not(target_os = "macos"))]
        {
            false
        }
    }

    pub fn set_running(&mut self, running: bool) -> Result<(), AudioError> {
        #[cfg(target_os = "macos")]
        {
            if running {
                self.stream.play()
            } else {
                self.stream.pause()
            }
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = running;
            Ok(())
        }
    }

    pub fn discard_stale_if_paused(&self, generation: u64) {
        #[cfg(target_os = "macos")]
        self.stream.discard_stale_if_paused(generation);
        #[cfg(not(target_os = "macos"))]
        let _ = generation;
    }

    #[cfg(any(target_os = "windows", target_os = "macos"))]
    pub fn diagnostics(&self) -> crate::model::OutputDiagnostics {
        crate::model::OutputDiagnostics {
            backend: self.stream.backend(),
            endpoint_buffer_frames: self.clock.endpoint_buffer_frames.load(Ordering::Relaxed),
        }
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    pub fn open(
        device_id: Option<&str>,
        sample_rate: Option<u32>,
        exclusive: bool,
        _start_playing: bool,
        clock: Arc<Clock>,
        output_id: u64,
    ) -> Result<(Self, PcmProducer), AudioError> {
        if exclusive {
            return Err(AudioError(
                "Exclusive output is not implemented on this platform".into(),
            ));
        }
        let device = crate::platform::output_device(device_id)?;
        let supported = match sample_rate {
            None => device.default_output_config()?,
            Some(rate) => select_output_config(device.supported_output_configs()?, rate)
                .ok_or_else(|| {
                    AudioError("Selected sample rate is unsupported by the output device".into())
                })?,
        };
        let rate = supported.sample_rate();
        let (producer, consumer) = pcm_channel(
            decoded_buffer_frames(rate),
            Arc::clone(&clock.producer_signal),
            output_id,
        );
        let config = supported.config();
        let stream = match supported.sample_format() {
            cpal::SampleFormat::F32 => build::<f32>(&device, config, consumer, clock.clone()),
            cpal::SampleFormat::I16 => build::<i16>(&device, config, consumer, clock.clone()),
            cpal::SampleFormat::U16 => build::<u16>(&device, config, consumer, clock.clone()),
            cpal::SampleFormat::I32 => build::<i32>(&device, config, consumer, clock.clone()),
            _ => return Err(AudioError("Unsupported output sample format".into())),
        }?;
        stream.play()?;
        Ok((
            Self {
                _stream: stream,
                clock,
                rate,
            },
            producer,
        ))
    }
}

#[cfg(any(test, not(target_os = "windows")))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum StreamErrorAction {
    CountXrun,
    RouteChanged,
    Fail,
    Ignore,
}

#[cfg(any(test, not(target_os = "windows")))]
pub(crate) fn classify_stream_error(kind: cpal::ErrorKind) -> StreamErrorAction {
    match kind {
        cpal::ErrorKind::Xrun => StreamErrorAction::CountXrun,
        cpal::ErrorKind::DeviceChanged => StreamErrorAction::RouteChanged,
        cpal::ErrorKind::RealtimeDenied => StreamErrorAction::Ignore,
        _ => StreamErrorAction::Fail,
    }
}

#[cfg(any(test, not(target_os = "windows")))]
pub(crate) fn callback_latency_secs(
    first_frame_latency_secs: f64,
    frames: usize,
    rate: u32,
) -> f64 {
    first_frame_latency_secs + frames as f64 / f64::from(rate.max(1))
}

#[cfg(any(test, not(target_os = "windows")))]
fn channel_rank(channels: u16) -> u8 {
    match channels {
        2 => 3,
        3.. => 2,
        1 => 1,
        0 => 0,
    }
}

#[cfg(any(test, not(target_os = "windows")))]
fn format_rank(format: cpal::SampleFormat) -> u8 {
    match format {
        cpal::SampleFormat::F32 => 4,
        cpal::SampleFormat::I32 => 3,
        cpal::SampleFormat::I16 => 2,
        cpal::SampleFormat::U16 => 1,
        _ => 0,
    }
}

#[cfg(any(test, not(target_os = "windows")))]
pub(crate) fn select_output_config(
    configs: impl Iterator<Item = cpal::SupportedStreamConfigRange>,
    rate: u32,
) -> Option<cpal::SupportedStreamConfig> {
    configs
        .filter(|config| {
            config.min_sample_rate() <= rate
                && config.max_sample_rate() >= rate
                && config.channels() > 0
                && format_rank(config.sample_format()) > 0
        })
        .max_by_key(|config| {
            (
                channel_rank(config.channels()),
                format_rank(config.sample_format()),
            )
        })
        .map(|config| config.with_sample_rate(rate))
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn build<T: SizedSample + FromSample<f32>>(
    device: &cpal::Device,
    config: cpal::StreamConfig,
    mut consumer: PcmConsumer,
    clock: Arc<Clock>,
) -> Result<cpal::Stream, cpal::Error> {
    let channels = usize::from(config.channels);
    let rate = config.sample_rate;
    let mut gain = GainRamp::default();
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

pub(crate) fn render<T: SizedSample + FromSample<f32>>(
    data: &mut [T],
    channels: usize,
    rate: u32,
    consumer: &mut PcmConsumer,
    clock: &Clock,
    ramp: &mut GainRamp,
) {
    let generation = clock.generation.load(Ordering::Acquire);
    let paused = clock.paused.load(Ordering::Acquire);
    data.fill(T::from_sample(0.0));
    let discarded = consumer.discard_stale(generation);
    if !clock.started.load(Ordering::Acquire) {
        clock.paused_silent.store(paused, Ordering::Release);
        if discarded > 0 {
            consumer.notify_space();
        }
        return;
    }
    let gain = f64::from_bits(clock.gain.load(Ordering::Relaxed)) as f32;
    ramp.target(
        if paused { 0.0 } else { gain },
        paused,
        clock.fade.load(Ordering::Relaxed),
        rate,
    );
    ramp.enter(generation);
    let mut underrun = false;
    let mut consumed = 0u64;
    let mut last_position = None;
    let mut aborted = false;
    let mut scratch = [0.0_f32; RENDER_CHUNK_FRAMES * 2];
    let mut gains = [0.0_f32; RENDER_CHUNK_FRAMES];

    for chunk in data.chunks_mut(RENDER_CHUNK_FRAMES * channels) {
        if generation != clock.generation.load(Ordering::Acquire) {
            aborted = true;
            break;
        }
        let chunk_frames = chunk.len() / channels;
        let mut active_frames = 0usize;
        for slot in &mut gains[..chunk_frames] {
            let g = ramp.next();
            if paused && g.abs() < 0.000001 {
                ramp.reset_underrun();
                break;
            }
            *slot = g;
            active_frames += 1;
        }
        if active_frames == 0 {
            break;
        }
        let popped = consumer.pop_chunk(generation, &mut scratch[..active_frames * 2]);
        for (i, output) in chunk.chunks_mut(channels).take(popped.frames).enumerate() {
            let shaped = ramp.shape_sample([scratch[i * 2], scratch[i * 2 + 1]], rate);
            write_samples(output, shaped, gains[i]);
        }
        if let Some(position) = popped.last_position {
            last_position = Some(position);
        }
        consumed += popped.frames as u64;
        if popped.hit_future_generation {
            aborted = true;
            break;
        }
        if popped.frames < active_frames {
            underrun = true;
            for (i, output) in chunk
                .chunks_mut(channels)
                .enumerate()
                .skip(popped.frames)
                .take(active_frames - popped.frames)
            {
                let tail = ramp.shape_underrun(rate);
                if tail != [0.0, 0.0] {
                    write_samples(output, tail, gains[i]);
                }
            }
        }
        if active_frames < chunk_frames {
            break;
        }
    }
    if generation == clock.generation.load(Ordering::Acquire) {
        if let Some(position) = last_position {
            clock.position.store(position.to_bits(), Ordering::Relaxed);
        }
        if consumed > 0 {
            clock.consumed.fetch_add(consumed, Ordering::Relaxed);
        }
        if !aborted {
            clock.record_callback(generation, underrun);
        }
    }
    let silent_while_paused = paused && consumed == 0 && ramp.value.abs() < 0.000001;
    clock
        .paused_silent
        .store(silent_while_paused, Ordering::Release);
    if consumed > 0 || discarded > 0 {
        consumer.notify_space();
    }
}

fn write_samples<T: SizedSample + FromSample<f32>>(output: &mut [T], samples: [f32; 2], gain: f32) {
    let left = if output.len() == 1 {
        (samples[0] + samples[1]) * 0.5
    } else {
        samples[0]
    };
    output[0] = T::from_sample((left * gain).clamp(-1.0, 1.0));
    if output.len() > 1 {
        output[1] = T::from_sample((samples[1] * gain).clamp(-1.0, 1.0));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pcm_buffer::{decoded_buffer_frames, pcm_channel};

    #[cfg(target_os = "windows")]
    #[test]
    fn empty_endpoint_is_counted_only_during_active_playback() {
        let clock = Clock::default();
        clock.record_endpoint_padding(0, 441);
        clock.started.store(true, Ordering::Release);
        clock.record_endpoint_padding(480, 441);
        assert_eq!(clock.endpoint_buffer_empty.load(Ordering::Acquire), 0);
        assert_eq!(clock.low_endpoint_padding.load(Ordering::Acquire), 0);

        clock.record_endpoint_padding(200, 441);
        assert_eq!(clock.low_endpoint_padding.load(Ordering::Acquire), 1);
        assert_eq!(clock.endpoint_buffer_empty.load(Ordering::Acquire), 0);

        clock.record_endpoint_padding(0, 441);
        assert_eq!(clock.endpoint_buffer_empty.load(Ordering::Acquire), 1);
        assert_eq!(clock.underruns.load(Ordering::Acquire), 0);

        clock.paused.store(true, Ordering::Release);
        clock.record_endpoint_padding(0, 441);
        clock.paused.store(false, Ordering::Release);
        clock.finished.store(true, Ordering::Release);
        clock.record_endpoint_padding(0, 441);
        assert_eq!(clock.endpoint_buffer_empty.load(Ordering::Acquire), 1);
    }

    #[cfg(any(target_os = "windows", target_os = "macos"))]
    #[test]
    fn callback_gap_records_maximum_only_during_active_playback() {
        let clock = Clock::default();
        clock.record_callback_gap(15_000);
        assert_eq!(clock.max_callback_gap_us.load(Ordering::Acquire), 0);

        clock.started.store(true, Ordering::Release);
        clock.record_callback_gap(12_000);
        clock.record_callback_gap(24_000);
        clock.record_callback_gap(8_000);
        assert_eq!(clock.max_callback_gap_us.load(Ordering::Acquire), 24_000);

        clock.paused.store(true, Ordering::Release);
        clock.record_callback_gap(99_000);
        clock.paused.store(false, Ordering::Release);
        clock.finished.store(true, Ordering::Release);
        clock.record_callback_gap(99_000);
        assert_eq!(clock.max_callback_gap_us.load(Ordering::Acquire), 24_000);
    }

    #[test]
    fn paused_seek_discards_old_pcm_and_keeps_the_new_pcm_paused() {
        let clock = Clock::default();
        let (mut producer, mut consumer) = pcm_channel(2, Arc::clone(&clock.producer_signal), 1);
        clock.paused.store(true, Ordering::Release);
        assert_eq!(producer.try_push_segment(&[[0.8; 2]; 2], 1, 0.98, 0.01), 2);
        clock.begin(2, 3.0);
        clock.started.store(true, Ordering::Release);
        let mut data = [1.0_f32; 2];
        let mut ramp = GainRamp::default();
        render(&mut data, 2, 48000, &mut consumer, &clock, &mut ramp);
        assert_eq!(data, [0.0; 2]);
        assert!(consumer.is_empty());
        assert_eq!(producer.try_push_segment(&[[0.2; 2]], 2, 3.0, 0.01), 1);
        render(&mut data, 2, 48000, &mut consumer, &clock, &mut ramp);
        assert_eq!(consumer.peek_generation(), Some(2));
        assert_eq!(f64::from_bits(clock.position.load(Ordering::Acquire)), 3.0);
        clock.paused.store(false, Ordering::Release);
        clock.gain.store(1.0_f64.to_bits(), Ordering::Release);
        render(&mut data, 2, 48000, &mut consumer, &clock, &mut ramp);
        assert!(consumer.is_empty());
        assert!((f64::from_bits(clock.position.load(Ordering::Acquire)) - 3.01).abs() < 1e-9);
    }

    #[test]
    fn render_holds_prebuffered_pcm_until_started_watermark_is_reached() {
        let clock = Clock::default();
        let (mut producer, mut consumer) = pcm_channel(8, Arc::clone(&clock.producer_signal), 1);
        clock.begin(1, 0.0);
        clock.gain.store(1.0_f64.to_bits(), Ordering::Release);
        assert_eq!(producer.try_push_segment(&[[0.5; 2]; 4], 1, 0.0, 0.01), 4);
        let mut data = [1.0_f32; 8];
        let mut ramp = GainRamp::default();
        render(&mut data, 2, 48000, &mut consumer, &clock, &mut ramp);
        assert_eq!(data, [0.0; 8]);
        assert_eq!(consumer.occupied_frames(), 4);
        assert_eq!(clock.underruns.load(Ordering::Acquire), 0);

        clock.started.store(true, Ordering::Release);
        render(&mut data, 2, 48000, &mut consumer, &clock, &mut ramp);
        assert!(consumer.is_empty());
        assert_eq!(clock.consumed.load(Ordering::Acquire), 4);
    }

    #[test]
    fn pause_fade_never_plays_audio_from_a_new_position() {
        let clock = Clock::default();
        let (mut producer, mut consumer) = pcm_channel(8, Arc::clone(&clock.producer_signal), 1);
        clock.fade.store(true, Ordering::Release);
        clock.gain.store(1.0_f64.to_bits(), Ordering::Release);
        let mut ramp = GainRamp::default();
        ramp.target(1.0, false, false, 48000);
        while ramp.next() < 1.0 {}

        // The queue ended, returned to the start and stopped.
        clock.begin(1, 0.0);
        clock.started.store(true, Ordering::Release);
        clock.paused.store(true, Ordering::Release);
        assert_eq!(producer.try_push_segment(&[[0.8; 2]; 4], 1, 0.0, 0.01), 4);
        let mut data = [1.0_f32; 8];
        render(&mut data, 2, 48000, &mut consumer, &clock, &mut ramp);
        assert_eq!(data, [0.0; 8]);
        assert_eq!(consumer.occupied_frames(), 4);
        assert_eq!(f64::from_bits(clock.position.load(Ordering::Acquire)), 0.0);

        // Resuming keeps the waiting audio and fades it in.
        clock.paused.store(false, Ordering::Release);
        render(&mut data, 2, 48000, &mut consumer, &clock, &mut ramp);
        assert!(consumer.is_empty());
        assert!(data[0] > 0.0 && data[0] < 0.01);

        // Pausing without a new position still fades the audio that was playing.
        assert_eq!(producer.try_push_segment(&[[0.8; 2]; 4], 1, 0.04, 0.01), 4);
        clock.paused.store(true, Ordering::Release);
        render(&mut data, 2, 48000, &mut consumer, &clock, &mut ramp);
        assert!(consumer.is_empty() && data[0] > 0.0);
    }

    #[test]
    fn seek_interrupts_backpressure_without_cancelling_the_download() {
        let clock = Clock::default();
        let (mut producer, _consumer) = pcm_channel(1, Arc::clone(&clock.producer_signal), 1);
        assert_eq!(producer.try_push_segment(&[[0.2; 2]], 1, 0.0, 1.0), 1);
        clock.begin(2, 3.0);
        let cancel = tokio_util::sync::CancellationToken::new();
        let mut pos = 1.0;
        assert_eq!(
            producer.push_frames(&[[0.2; 2]], 1, &mut pos, 1.0, &cancel, &clock),
            0
        );
        assert!(!cancel.is_cancelled());
    }

    #[test]
    fn push_frames_batches_slice_and_aborts_cleanly_on_generation_change() {
        let clock = Clock::default();
        let (mut producer, consumer) = pcm_channel(4, Arc::clone(&clock.producer_signal), 1);
        clock.begin(1, 0.0);
        let cancel = tokio_util::sync::CancellationToken::new();
        let batch = [[0.1, -0.1], [0.2, -0.2], [0.3, -0.3]];
        let mut pos = 0.0;
        assert_eq!(
            producer.push_frames(&batch, 1, &mut pos, 0.1, &cancel, &clock),
            3
        );
        assert_eq!(consumer.occupied_frames(), 3);

        clock.begin(2, 1.0);
        assert_eq!(
            producer.push_frames(&batch, 1, &mut pos, 0.1, &cancel, &clock),
            0
        );
    }

    #[test]
    fn underrun_ramps_smoothly_to_silence_and_recovers_without_hard_step() {
        let rate = 1000; // 2 ms fade = 2 frames
        let clock = Clock::default();
        let (mut producer, mut consumer) = pcm_channel(8, Arc::clone(&clock.producer_signal), 1);
        clock.begin(1, 0.0);
        clock.started.store(true, Ordering::Release);
        clock.gain.store(1.0_f64.to_bits(), Ordering::Release);
        let mut ramp = GainRamp::default();
        ramp.target(1.0, false, false, rate);
        while ramp.next() < 1.0 {}

        assert_eq!(producer.try_push_segment(&[[0.8, -0.8]], 1, 0.4, 0.1), 1);
        // 1 valid frame + 3 underrun frames -> smooth fade down (0.8 -> 0.4 -> 0.0 -> 0.0)
        let mut data = [0.0_f32; 8];
        render(&mut data, 2, rate, &mut consumer, &clock, &mut ramp);
        assert!((data[0] - 0.8).abs() < 1e-5);
        assert!((data[2] - 0.4).abs() < 1e-5);
        assert_eq!(data[4], 0.0);
        assert_eq!(data[6], 0.0);
        assert_eq!(clock.consumed.load(Ordering::Acquire), 1);
        assert_eq!(clock.underruns.load(Ordering::Acquire), 1);

        // Next 2 frames recover smoothly (0.4 -> 0.8) instead of stepping 0.0 -> 0.8.
        assert_eq!(producer.try_push_segment(&[[0.8, -0.8]; 2], 1, 0.5, 0.1), 2);
        let mut recovery = [0.0_f32; 4];
        render(&mut recovery, 2, rate, &mut consumer, &clock, &mut ramp);
        assert!((recovery[0] - 0.4).abs() < 1e-5);
        assert!((recovery[2] - 0.8).abs() < 1e-5);
        assert_eq!(clock.consumed.load(Ordering::Acquire), 3);
    }

    #[test]
    fn stream_errors_classify_xruns_route_changes_and_fatal_failures() {
        assert_eq!(
            classify_stream_error(cpal::ErrorKind::Xrun),
            StreamErrorAction::CountXrun
        );
        assert_eq!(
            classify_stream_error(cpal::ErrorKind::DeviceChanged),
            StreamErrorAction::RouteChanged
        );
        assert_eq!(
            classify_stream_error(cpal::ErrorKind::RealtimeDenied),
            StreamErrorAction::Ignore
        );
        assert_eq!(
            classify_stream_error(cpal::ErrorKind::DeviceNotAvailable),
            StreamErrorAction::Fail
        );
        assert_eq!(
            classify_stream_error(cpal::ErrorKind::StreamInvalidated),
            StreamErrorAction::Fail
        );

        let clock = Clock::default();
        clock.record_xrun();
        assert_eq!(clock.underruns.load(Ordering::Acquire), 0);
        clock.started.store(true, Ordering::Release);
        clock.record_xrun();
        assert_eq!(clock.underruns.load(Ordering::Acquire), 1);
        clock.paused.store(true, Ordering::Release);
        clock.record_xrun();
        assert_eq!(clock.underruns.load(Ordering::Acquire), 1);
        clock.paused.store(false, Ordering::Release);
        clock.finished.store(true, Ordering::Release);
        clock.record_xrun();
        assert_eq!(clock.underruns.load(Ordering::Acquire), 1);
    }

    #[test]
    fn decoded_buffer_and_callback_latency_cover_three_seconds_and_block_duration() {
        assert_eq!(decoded_buffer_frames(44100), 132300);
        assert_eq!(decoded_buffer_frames(48000), 144000);
        let latency = callback_latency_secs(0.010, 480, 48000);
        assert!((latency - 0.020).abs() < 1e-9);
    }

    #[test]
    fn select_output_config_prefers_stereo_and_f32_over_earlier_candidates() {
        let range = |channels, format| {
            cpal::SupportedStreamConfigRange::new(
                channels,
                44100,
                96000,
                cpal::SupportedBufferSize::Unknown,
                format,
            )
        };
        let selected = select_output_config(
            [
                range(1, cpal::SampleFormat::F32),
                range(6, cpal::SampleFormat::F32),
                range(2, cpal::SampleFormat::I16),
                range(2, cpal::SampleFormat::F32),
            ]
            .into_iter(),
            48000,
        )
        .expect("matching config");
        assert_eq!(selected.channels(), 2);
        assert_eq!(selected.sample_format(), cpal::SampleFormat::F32);
        assert_eq!(selected.sample_rate(), 48000);
    }

    #[test]
    fn paused_silent_tracks_unstarted_and_pause_fade_completion() {
        let clock = Clock::default();
        clock.generation.store(1, Ordering::Release);
        clock.gain.store(1.0_f64.to_bits(), Ordering::Release);
        clock.fade.store(true, Ordering::Release);
        let (mut producer, mut consumer) = pcm_channel(4096, clock.producer_signal.clone(), 1);
        let mut ramp = GainRamp::default();
        let mut buf = [0.0_f32; 64];

        // Paused before playback starts -> immediately silent.
        clock.paused.store(true, Ordering::Release);
        render(&mut buf, 2, 1000, &mut consumer, &clock, &mut ramp);
        assert!(clock.paused_silent.load(Ordering::Acquire));

        // Active playback -> not paused_silent.
        assert_eq!(
            producer.try_push_segment(&[[0.5, 0.5]; 2000], 1, 0.0, 0.001),
            2000
        );
        clock.started.store(true, Ordering::Release);
        clock.paused.store(false, Ordering::Release);
        render(&mut buf, 2, 1000, &mut consumer, &clock, &mut ramp);
        assert!(!clock.paused_silent.load(Ordering::Acquire));

        // A 60 ms fade at 1 kHz spans two 32-frame stereo callbacks.
        clock.paused.store(true, Ordering::Release);
        render(&mut buf, 2, 1000, &mut consumer, &clock, &mut ramp);
        assert!(!clock.paused_silent.load(Ordering::Acquire));
        assert!(buf[62] > 0.0 && buf[62] < buf[0]);

        // The tail reaches silence inside the second callback.
        render(&mut buf, 2, 1000, &mut consumer, &clock, &mut ramp);
        assert!(!clock.paused_silent.load(Ordering::Acquire));
        assert!(buf[0] > 0.0);
        assert_eq!(&buf[56..], &[0.0; 8]);

        // Subsequent callback consumes 0 frames at zero gain -> paused_silent is true.
        render(&mut buf, 2, 1000, &mut consumer, &clock, &mut ramp);
        assert!(clock.paused_silent.load(Ordering::Acquire));
    }
}
