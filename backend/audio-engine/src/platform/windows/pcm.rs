use crate::{
    gain::GainRamp,
    model::AudioError,
    output::{render, Clock},
    pcm_buffer::PcmConsumer,
};
use cpal::Sample;
use std::{sync::atomic::Ordering, time::Instant};
use wasapi::{AudioClient, AudioRenderClient, SampleType, WaveFormat};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum BufferMode {
    Shared,
    ExclusivePolling,
    ExclusiveEventDriven,
}

impl BufferMode {
    pub(super) fn from_flags(exclusive: bool, event_driven: bool) -> Self {
        match (exclusive, event_driven) {
            (true, true) => Self::ExclusiveEventDriven,
            (true, false) => Self::ExclusivePolling,
            (false, _) => Self::Shared,
        }
    }

    pub(super) fn is_exclusive(self) -> bool {
        !matches!(self, Self::Shared)
    }
}

pub(super) fn frames_to_write(mode: BufferMode, capacity: usize, padding: Option<usize>) -> usize {
    match mode {
        // WASAPI event-driven exclusive mode uses a double-buffered (ping-pong) endpoint where
        // each signaled event requires writing the full buffer frame count; GetCurrentPadding
        // reflects the currently playing DMA buffer and must not be subtracted.
        BufferMode::ExclusiveEventDriven => capacity,
        BufferMode::Shared | BufferMode::ExclusivePolling => {
            capacity.saturating_sub(padding.unwrap_or(0))
        }
    }
}

pub(super) struct Buffer {
    samples: Vec<f32>,
    bytes: Vec<u8>,
    format: WaveFormat,
    ramp: GainRamp,
    mode: BufferMode,
    capacity: usize,
    low_padding_threshold: usize,
    stream_latency: f64,
    last_write: Option<Instant>,
}

impl Buffer {
    pub fn new(
        format: &WaveFormat,
        client: &AudioClient,
        mode: BufferMode,
    ) -> Result<Self, AudioError> {
        let capacity = client.get_buffer_size()? as usize;
        let rate = format.get_samplespersec() as usize;
        let low_padding_threshold = (rate / 100).min(capacity / 2);
        let samples = capacity * usize::from(format.get_nchannels());
        Ok(Self {
            samples: vec![0.0; samples],
            bytes: vec![0; capacity * format.get_blockalign() as usize],
            format: format.clone(),
            ramp: GainRamp::default(),
            mode,
            capacity,
            low_padding_threshold,
            stream_latency: client.get_stream_latency()? as f64 / 10_000_000.0,
            last_write: None,
        })
    }

    pub fn capacity(&self) -> u32 {
        self.capacity as u32
    }

    pub fn write(
        &mut self,
        client: &AudioClient,
        output: &AudioRenderClient,
        consumer: &mut PcmConsumer,
        clock: &Clock,
    ) -> Result<(), AudioError> {
        let now = Instant::now();
        if let Some(previous) = self.last_write.replace(now) {
            clock.record_callback_gap(now.saturating_duration_since(previous).as_micros() as u64);
        }
        let channels = usize::from(self.format.get_nchannels());
        let rate = self.format.get_samplespersec();
        let (frames, latency) = match self.mode {
            BufferMode::ExclusiveEventDriven => (
                frames_to_write(self.mode, self.capacity, None),
                self.stream_latency + self.capacity as f64 / f64::from(rate),
            ),
            BufferMode::ExclusivePolling => {
                let padding = client.get_current_padding()? as usize;
                let frames = frames_to_write(self.mode, self.capacity, Some(padding));
                if frames == 0 {
                    return Ok(());
                }
                (
                    frames,
                    self.stream_latency + padding as f64 / f64::from(rate),
                )
            }
            BufferMode::Shared => {
                let padding = client.get_current_padding()? as usize;
                let frames = frames_to_write(self.mode, self.capacity, Some(padding));
                if frames == 0 {
                    return Ok(());
                }
                clock.record_endpoint_padding(padding, self.low_padding_threshold);
                // Position tracks the last rendered sample. Its packet fills the
                // space available when padding was sampled.
                (
                    frames,
                    self.stream_latency
                        .max(self.capacity as f64 / f64::from(rate)),
                )
            }
        };
        if frames == 0 {
            return Ok(());
        }
        clock.latency.store(latency.to_bits(), Ordering::Release);
        let samples = &mut self.samples[..frames * channels];
        let generation = clock.generation.load(Ordering::Acquire);
        render(samples, channels, rate, consumer, clock, &mut self.ramp);
        let bytes = &mut self.bytes[..frames * self.format.get_blockalign() as usize];
        encode(samples, bytes, &self.format)?;
        output.write_to_device(bytes, None)?;
        if self.mode.is_exclusive() && generation == clock.generation.load(Ordering::Acquire) {
            clock.visualizer.record(generation, rate, samples);
        }
        Ok(())
    }
}

fn encode(samples: &[f32], bytes: &mut [u8], format: &WaveFormat) -> Result<(), AudioError> {
    let width = usize::from(format.get_bitspersample() / 8);
    let kind = format.get_subformat()?;
    for (sample, output) in samples.iter().zip(bytes.chunks_exact_mut(width)) {
        match (kind, width) {
            (SampleType::Float, 4) => output.copy_from_slice(&sample.to_le_bytes()),
            (SampleType::Int, 2) => {
                output.copy_from_slice(&i16::from_sample(*sample).to_le_bytes())
            }
            (SampleType::Int, 3) => {
                output.copy_from_slice(&i32::from_sample(*sample).to_le_bytes()[1..])
            }
            (SampleType::Int, 4) => {
                let shift = 32 - format.get_validbitspersample();
                let value = (i32::from_sample(*sample) >> shift) << shift;
                output.copy_from_slice(&value.to_le_bytes());
            }
            _ => return Err(AudioError("Unsupported WASAPI PCM representation".into())),
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pcm_formats_preserve_signed_amplitude_and_container_alignment() {
        for (bits, valid, expected) in [
            (16, 16, vec![0, 128, 0, 64]),
            (24, 24, vec![0, 0, 128, 0, 0, 64]),
            (32, 24, vec![0, 0, 0, 128, 0, 0, 0, 64]),
            (32, 32, vec![0, 0, 0, 128, 0, 0, 0, 64]),
        ] {
            let format = WaveFormat::new(bits, valid, SampleType::Int, 48000, 2, None);
            let mut bytes = vec![0; expected.len()];
            encode(&[-1.0, 0.5], &mut bytes, &format).unwrap();
            assert_eq!(bytes, expected);
        }
        let format = WaveFormat::new(32, 32, SampleType::Float, 48000, 2, None);
        let mut bytes = [0; 8];
        encode(&[-1.0, 0.5], &mut bytes, &format).unwrap();
        assert_eq!(&bytes[..4], &(-1.0_f32).to_le_bytes());
        assert_eq!(&bytes[4..], &0.5_f32.to_le_bytes());
    }

    #[test]
    fn event_driven_exclusive_always_writes_full_endpoint_buffer() {
        assert_eq!(
            BufferMode::from_flags(true, true),
            BufferMode::ExclusiveEventDriven
        );
        assert_eq!(
            BufferMode::from_flags(true, false),
            BufferMode::ExclusivePolling
        );
        assert_eq!(BufferMode::from_flags(false, true), BufferMode::Shared);

        assert_eq!(
            frames_to_write(BufferMode::ExclusiveEventDriven, 1440, Some(1440)),
            1440
        );
        assert_eq!(
            frames_to_write(BufferMode::ExclusiveEventDriven, 1440, None),
            1440
        );
        assert_eq!(
            frames_to_write(BufferMode::ExclusivePolling, 1440, Some(1000)),
            440
        );
        assert_eq!(frames_to_write(BufferMode::Shared, 7200, Some(7200)), 0);
    }
}
