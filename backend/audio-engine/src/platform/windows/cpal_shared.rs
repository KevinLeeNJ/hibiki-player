use super::render_schedule;
use crate::{
    gain::GainRamp,
    model::AudioError,
    output::{render, Clock},
    pcm_buffer::{decoded_buffer_frames, pcm_channel, PcmProducer},
};
use cpal::traits::{DeviceTrait, StreamTrait};
use std::{
    sync::{atomic::Ordering, Arc},
    time::Instant,
};

thread_local! {
    static AUDIO_PRIORITY: Option<render_schedule::AudioPriority> =
        render_schedule::AudioPriority::register();
}

pub(super) fn open(
    id: Option<&str>,
    rate: Option<u32>,
    clock: Arc<Clock>,
    output_id: u64,
) -> Result<(cpal::Stream, PcmProducer, u32), AudioError> {
    let device = crate::platform::output_device(id)?;
    let rate = match rate {
        Some(rate) => rate,
        None => device.default_output_config()?.sample_rate(),
    };
    let config = cpal::StreamConfig {
        channels: 2,
        sample_rate: rate,
        buffer_size: cpal::BufferSize::Fixed(render_schedule::shared_buffer_frames(rate)),
    };
    let (producer, mut consumer) = pcm_channel(
        decoded_buffer_frames(rate),
        Arc::clone(&clock.producer_signal),
        output_id,
    );
    let mut gain = GainRamp::default();
    let mut endpoint_capacity = None;
    let mut last_callback: Option<Instant> = None;
    let failure = Arc::clone(&clock);
    let stream = device.build_output_stream(
        config,
        move |data: &mut [f32], info| {
            let now = Instant::now();
            if let Some(previous) = last_callback.replace(now) {
                clock.record_callback_gap(
                    now.saturating_duration_since(previous).as_micros() as u64,
                );
            }
            let frames = data.len() / 2;
            match endpoint_capacity {
                None => {
                    // CPAL 0.18.2 supplies all available frames in shared mode.
                    // The first packet comes from a fresh, empty render buffer.
                    AUDIO_PRIORITY.with(|_| {});
                    clock
                        .endpoint_buffer_frames
                        .store(frames as u32, Ordering::Relaxed);
                    endpoint_capacity = Some(frames);
                }
                Some(capacity) => {
                    let low_threshold = (rate as usize / 100).min(capacity / 2);
                    clock.record_endpoint_padding(capacity.saturating_sub(frames), low_threshold);
                }
            }
            let timestamp = info.timestamp();
            let first_frame_latency = timestamp
                .playback
                .duration_since(timestamp.callback)
                .as_secs_f64();
            let latency = first_frame_latency + frames as f64 / f64::from(rate);
            clock.latency.store(latency.to_bits(), Ordering::Relaxed);
            let generation = clock.generation.load(Ordering::Acquire);
            render(data, 2, rate, &mut consumer, &clock, &mut gain);
            if generation == clock.generation.load(Ordering::Acquire) {
                clock.visualizer.record(generation, rate, data);
            }
        },
        move |error| {
            eprintln!("CPAL shared output error: {error}");
            failure.failed.store(true, Ordering::Release);
        },
        None,
    )?;
    stream.play()?;
    Ok((stream, producer, rate))
}
