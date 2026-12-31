use crate::model::{AudioError, RawVisualizerSamples, VisualizerSamples};
use base64::{engine::general_purpose::STANDARD, Engine};
use cpal::Sample;
use std::{
    sync::{
        atomic::{AtomicBool, AtomicU16, AtomicU32, AtomicU64, Ordering},
        OnceLock,
    },
    time::Instant,
};

const LEASE_MS: u64 = 250;
const MAX_RATE: usize = 384_000;
const STEREO: usize = 2;
/// Power-of-two ring capacity (> 3x the 100 ms max window at 384 kHz stereo = 76,800 samples)
/// so the single reader has generous wrap-around headroom without any locks.
const RING_LEN: usize = 1 << 18;
const RING_MASK: usize = RING_LEN - 1;

pub(crate) struct VisualizerTap {
    origin: Instant,
    active: AtomicBool,
    last_read_ms: AtomicU64,
    generation: AtomicU64,
    rate: AtomicU32,
    epoch_start_pos: AtomicU64,
    write_pos: AtomicU64,
    read_pos: AtomicU64,
    ring: OnceLock<Box<[AtomicU16]>>,
}

impl Default for VisualizerTap {
    fn default() -> Self {
        Self {
            origin: Instant::now(),
            active: AtomicBool::new(false),
            last_read_ms: AtomicU64::new(0),
            generation: AtomicU64::new(0),
            rate: AtomicU32::new(0),
            epoch_start_pos: AtomicU64::new(0),
            write_pos: AtomicU64::new(0),
            read_pos: AtomicU64::new(0),
            ring: OnceLock::new(),
        }
    }
}

impl VisualizerTap {
    pub fn is_active(&self) -> bool {
        self.active.load(Ordering::Acquire)
    }

    fn now_ms(&self) -> u64 {
        (self.origin.elapsed().as_millis() as u64).saturating_add(1)
    }

    fn ring(&self) -> &[AtomicU16] {
        self.ring
            .get_or_init(|| (0..RING_LEN).map(|_| AtomicU16::new(0)).collect())
    }

    /// Lock-free, allocation-free SPSC write called from the real-time audio output thread
    /// for interleaved stereo `f32` PCM buffers.
    #[cfg(any(target_os = "macos", test))]
    pub fn record(&self, generation: u64, rate: u32, samples: &[f32]) {
        self.record_strided(generation, rate, samples, STEREO);
    }

    /// Lock-free, allocation-free SPSC write supporting mono, stereo, and multichannel
    /// interleaved `f32` buffers (takes front-left/front-right when `channels > 2`).
    pub fn record_strided(&self, generation: u64, rate: u32, samples: &[f32], channels: usize) {
        if !self.is_active() || channels == 0 {
            return;
        }
        let last_read = self.last_read_ms.load(Ordering::Acquire);
        if last_read == 0 || self.now_ms().saturating_sub(last_read) > LEASE_MS {
            self.active.store(false, Ordering::Release);
            return;
        }
        let Some(ring) = self.ring.get() else {
            return;
        };
        let capacity = window_capacity(rate);
        if capacity == 0 || samples.is_empty() {
            return;
        }
        let max_frames = capacity / STEREO;
        let total_frames = samples.len() / channels;
        if total_frames == 0 {
            return;
        }
        let skip_frames = total_frames.saturating_sub(max_frames);
        let recent = &samples[skip_frames * channels..total_frames * channels];
        let mut write = self.write_pos.load(Ordering::Relaxed);
        if self.generation.load(Ordering::Relaxed) != generation
            || self.rate.load(Ordering::Relaxed) != rate
        {
            self.generation.store(generation, Ordering::Release);
            self.rate.store(rate, Ordering::Release);
            self.epoch_start_pos.store(write, Ordering::Release);
        }
        if channels == STEREO {
            for &sample in recent {
                let encoded = i16::from_sample(sample) as u16;
                ring[(write as usize) & RING_MASK].store(encoded, Ordering::Relaxed);
                write = write.wrapping_add(1);
            }
        } else if channels == 1 {
            for &sample in recent {
                let encoded = i16::from_sample(sample) as u16;
                ring[(write as usize) & RING_MASK].store(encoded, Ordering::Relaxed);
                write = write.wrapping_add(1);
                ring[(write as usize) & RING_MASK].store(encoded, Ordering::Relaxed);
                write = write.wrapping_add(1);
            }
        } else {
            for frame in recent.chunks_exact(channels) {
                let left = i16::from_sample(frame[0]) as u16;
                let right = i16::from_sample(frame[1]) as u16;
                ring[(write as usize) & RING_MASK].store(left, Ordering::Relaxed);
                write = write.wrapping_add(1);
                ring[(write as usize) & RING_MASK].store(right, Ordering::Relaxed);
                write = write.wrapping_add(1);
            }
        }
        self.write_pos.store(write, Ordering::Release);
    }

    /// Single-consumer read returning raw stereo little-endian i16 PCM bytes (no base64).
    pub fn read_raw(
        &self,
        generation: u64,
        rate: u32,
    ) -> Result<Option<RawVisualizerSamples>, AudioError> {
        let ring = self.ring();
        let now_ms = self.now_ms();
        let prev_read_ms = self.last_read_ms.swap(now_ms, Ordering::AcqRel);
        self.active.store(true, Ordering::Release);

        let write_before = self.write_pos.load(Ordering::Acquire);
        let expired = prev_read_ms == 0 || now_ms.saturating_sub(prev_read_ms) > LEASE_MS;
        if expired {
            self.read_pos.store(write_before, Ordering::Relaxed);
            return Ok(None);
        }

        let cur_gen = self.generation.load(Ordering::Acquire);
        let cur_rate = self.rate.load(Ordering::Acquire);
        if cur_gen != generation || cur_rate != rate {
            self.read_pos.store(write_before, Ordering::Relaxed);
            return Ok(None);
        }

        let capacity = window_capacity(rate) as u64;
        let epoch_start = self.epoch_start_pos.load(Ordering::Acquire);
        let prev_pos = self.read_pos.load(Ordering::Relaxed);
        let start = prev_pos
            .max(epoch_start)
            .max(write_before.saturating_sub(capacity));
        if start >= write_before {
            return Ok(None);
        }

        let count = (write_before - start) as usize;
        let mut bytes = Vec::with_capacity(count * 2);
        for pos in start..write_before {
            let sample = ring[(pos as usize) & RING_MASK].load(Ordering::Relaxed) as i16;
            bytes.extend_from_slice(&sample.to_le_bytes());
        }

        let write_after = self.write_pos.load(Ordering::Acquire);
        if self.generation.load(Ordering::Acquire) != generation
            || self.rate.load(Ordering::Acquire) != rate
            || write_after.saturating_sub(start) > RING_LEN as u64
        {
            self.read_pos.store(write_after, Ordering::Relaxed);
            return Ok(None);
        }
        self.read_pos.store(write_before, Ordering::Relaxed);

        Ok(Some(RawVisualizerSamples {
            generation,
            sample_rate: rate,
            pcm_bytes: bytes,
        }))
    }

    /// Single-consumer read called from the control thread.
    pub fn read(
        &self,
        generation: u64,
        rate: u32,
    ) -> Result<Option<VisualizerSamples>, AudioError> {
        Ok(self
            .read_raw(generation, rate)?
            .map(|raw| VisualizerSamples {
                generation: raw.generation,
                sample_rate: raw.sample_rate,
                pcm: STANDARD.encode(raw.pcm_bytes),
            }))
    }
}

fn window_capacity(rate: u32) -> usize {
    (rate as usize).min(MAX_RATE) * STEREO / 10
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{sync::Arc, time::Duration};

    #[test]
    fn captures_bounded_stereo_pcm_on_demand_and_discards_stale_generations() {
        let tap = VisualizerTap::default();
        assert!(!tap.is_active());
        tap.record(1, 48_000, &[1.0, 1.0]);
        assert!(tap.read(1, 48_000).unwrap().is_none());
        assert!(tap.is_active());

        let mut samples = vec![0.0; 9_600];
        samples.extend([-1.0, 0.5]);
        tap.record(1, 48_000, &samples);
        let packet = tap.read(1, 48_000).unwrap().unwrap();
        assert_eq!(packet.generation, 1);
        assert_eq!(packet.sample_rate, 48_000);
        let pcm = STANDARD.decode(packet.pcm).unwrap();
        assert_eq!(pcm.len(), 19_200);
        assert_eq!(pcm[pcm.len() - 4..], [0, 128, 0, 64]);
        assert!(tap.read(1, 48_000).unwrap().is_none());

        tap.record(1, 48_000, &[1.0, 1.0]);
        assert!(tap.read(2, 44_100).unwrap().is_none());
        tap.record(2, 44_100, &[0.0, 0.0]);
        let packet = tap.read(2, 44_100).unwrap().unwrap();
        assert_eq!(STANDARD.decode(packet.pcm).unwrap(), [0; 4]);

        let expired = tap.now_ms().saturating_sub(LEASE_MS + 10);
        tap.last_read_ms.store(expired.max(1), Ordering::Release);
        std::thread::sleep(Duration::from_millis(LEASE_MS + 20));
        tap.record(2, 44_100, &[0.5, 0.5]);
        assert!(!tap.is_active());
    }

    #[test]
    fn concurrent_spsc_record_and_read_never_block_or_corrupt_samples() {
        let tap = Arc::new(VisualizerTap::default());
        assert!(tap.read(1, 48_000).unwrap().is_none());

        let writer_tap = Arc::clone(&tap);
        let writer = std::thread::spawn(move || {
            let block = [0.5_f32; 512];
            for _ in 0..200 {
                writer_tap.record(1, 48_000, &block);
                std::thread::yield_now();
            }
        });

        let expected = i16::from_sample(0.5_f32).to_le_bytes();
        let mut received_packets = 0usize;
        for _ in 0..50 {
            if let Some(packet) = tap.read(1, 48_000).unwrap() {
                let pcm = STANDARD.decode(packet.pcm).unwrap();
                assert_eq!(pcm.len() % 2, 0);
                assert!(pcm
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .all(|bytes| *bytes == expected));
                received_packets += 1;
            }
            std::thread::yield_now();
        }
        writer.join().unwrap();
        if let Some(packet) = tap.read(1, 48_000).unwrap() {
            let pcm = STANDARD.decode(packet.pcm).unwrap();
            assert!(pcm
                .as_chunks::<2>()
                .0
                .iter()
                .all(|bytes| *bytes == expected));
            received_packets += 1;
        }
        assert!(received_packets > 0);
    }

    #[test]
    fn record_strided_extracts_stereo_from_multichannel_and_mono_buffers() {
        let tap = VisualizerTap::default();
        assert!(tap.read_raw(1, 48_000).unwrap().is_none());

        // 6-channel (5.1) interleaved: L=-1.0, R=0.5, C=0.9, LFE=0.9, SL=0.9, SR=0.9
        let surround = [-1.0_f32, 0.5, 0.9, 0.9, 0.9, 0.9];
        tap.record_strided(1, 48_000, &surround, 6);
        let raw = tap.read_raw(1, 48_000).unwrap().unwrap();
        assert_eq!(raw.pcm_bytes, [0, 128, 0, 64]);

        // Mono buffer duplicates sample to stereo L/R
        tap.record_strided(1, 48_000, &[0.5_f32], 1);
        let mono = tap.read_raw(1, 48_000).unwrap().unwrap();
        assert_eq!(mono.pcm_bytes, [0, 64, 0, 64]);
    }
}
