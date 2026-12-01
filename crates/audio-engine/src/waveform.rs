const BUCKETS: usize = 256;

/// Streams decoded stereo PCM into 256 normalized `u8` peak buckets in < 2 KB of state.
pub struct WaveformCollector {
    buckets: [f32; BUCKETS],
    duration: f64,
    active: bool,
    has_samples: bool,
}

impl WaveformCollector {
    pub fn new(start: f64, duration: f64) -> Self {
        Self {
            buckets: [0.0; BUCKETS],
            duration,
            active: start == 0.0 && duration > 0.0 && duration.is_finite(),
            has_samples: false,
        }
    }

    pub fn invalidate(&mut self) {
        self.active = false;
    }

    pub fn record(&mut self, position_sec: f64, frames: &[[f32; 2]], sample_rate: u32) {
        if !self.active || frames.is_empty() || self.duration <= 0.0 || sample_rate == 0 {
            return;
        }
        // Decimate peak scanning (~3 kHz effective rate) so high-sample-rate decode loops
        // spend negligible CPU on non-realtime waveform visualization.
        let stride = (sample_rate / 3_000).max(1) as usize;
        let scale = BUCKETS as f64 / self.duration;
        let bucket_step = (stride as f64 / f64::from(sample_rate)) * scale;
        let mut bucket_pos = position_sec * scale;
        for frame in frames.iter().step_by(stride) {
            if bucket_pos >= 0.0 {
                let bucket = (bucket_pos as usize).min(BUCKETS - 1);
                let peak = frame[0].abs().max(frame[1].abs());
                if peak > self.buckets[bucket] {
                    self.buckets[bucket] = peak;
                }
            }
            bucket_pos += bucket_step;
        }
        self.has_samples = true;
    }

    pub fn finish(&mut self) -> Option<Vec<u8>> {
        if !self.active || !self.has_samples {
            return None;
        }
        self.active = false;
        let max_peak = self
            .buckets
            .iter()
            .copied()
            .fold(0.0_f32, f32::max)
            .max(1e-6);
        Some(
            self.buckets
                .iter()
                .map(|&v| ((v / max_peak).clamp(0.0, 1.0) * 255.0).round() as u8)
                .collect(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collector_records_256_normalized_peaks_and_respects_invalidation() {
        let mut collector = WaveformCollector::new(0.0, 10.0);
        collector.record(0.0, &[[0.25, -0.25]; 100], 100);
        collector.record(5.0, &[[0.5, 0.5]; 100], 100);
        let peaks = collector.finish().expect("waveform peaks");
        assert_eq!(peaks.len(), 256);
        assert_eq!(peaks[0], 128);
        assert_eq!(peaks[128], 255);

        let mut sought = WaveformCollector::new(0.0, 10.0);
        sought.invalidate();
        sought.record(1.0, &[[0.5, 0.5]; 100], 100);
        assert!(sought.finish().is_none());
    }
}
