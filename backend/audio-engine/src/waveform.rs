use crate::analysis::{Analyzer, AudioFeatures, TransitionHints};
mod preview;
pub(crate) use preview::PreviewSource;

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::{Duration, Instant};

const BUCKETS: usize = 256;
const PROGRESSIVE_INTERVAL: Duration = Duration::from_millis(1_500);

/// Streams decoded stereo PCM into 256 normalized `u8` peak buckets in < 2 KB of state.
pub struct WaveformCollector {
    buckets: [f32; BUCKETS],
    duration: f64,
    next_position: f64,
    recording: bool,
    complete: bool,
    has_samples: bool,
    dirty: bool,
    last_emit: Option<Instant>,
    preview_done: Option<Arc<AtomicBool>>,
    pub(crate) hints: Arc<std::sync::OnceLock<TransitionHints>>,
    analyzer: Option<Box<Analyzer>>,
}

impl WaveformCollector {
    pub fn record_next(&mut self, frames: &[[f32; 2]], rate: u32) {
        self.record(self.next_position, frames, rate);
    }

    pub fn new(start: f64, duration: f64) -> Self {
        let valid_duration = duration > 0.0 && duration.is_finite();
        Self {
            buckets: [0.0; BUCKETS],
            duration,
            next_position: start,
            recording: valid_duration,
            complete: start == 0.0 && valid_duration,
            has_samples: false,
            dirty: false,
            last_emit: None,
            preview_done: None,
            hints: Arc::default(),
            analyzer: None,
        }
    }

    pub fn invalidate(&mut self) {
        // Sought tracks still collect progressive peaks for decoded regions,
        // but are not marked complete so partial data is never persisted to SQLite.
        self.complete = false;
        self.analyzer = None;
    }

    pub fn take_features(&mut self) -> Option<Box<AudioFeatures>> {
        self.analyzer.take()?.finish(self.duration).map(Box::new)
    }

    pub fn record(&mut self, position_sec: f64, frames: &[[f32; 2]], sample_rate: u32) {
        if self
            .preview_done
            .as_ref()
            .is_some_and(|done| done.load(Ordering::Relaxed))
        {
            self.recording = false;
            self.complete = false;
            self.preview_done = None;
        }
        if !self.recording || frames.is_empty() || self.duration <= 0.0 || sample_rate == 0 {
            return;
        }
        self.next_position = position_sec + frames.len() as f64 / f64::from(sample_rate);
        if let Some(analyzer) = &mut self.analyzer {
            analyzer.record(frames);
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
                    self.dirty = true;
                }
            }
            bucket_pos += bucket_step;
        }
        self.has_samples = true;
    }

    pub fn take_progressive(&mut self) -> Option<Vec<u8>> {
        if !self.recording || !self.dirty || !self.has_samples {
            return None;
        }
        let now = Instant::now();
        if self
            .last_emit
            .is_some_and(|prev| now.duration_since(prev) < PROGRESSIVE_INTERVAL)
        {
            return None;
        }
        self.dirty = false;
        self.last_emit = Some(now);
        Some(self.normalize())
    }

    pub fn finish(&mut self) -> Option<Vec<u8>> {
        if !self.complete || !self.has_samples {
            return None;
        }
        if self
            .preview_done
            .as_ref()
            .is_some_and(|done| done.swap(true, Ordering::AcqRel))
        {
            return None;
        }
        self.complete = false;
        self.dirty = false;
        Some(self.normalize())
    }

    fn normalize(&self) -> Vec<u8> {
        let max_peak = self
            .buckets
            .iter()
            .copied()
            .fold(0.0_f32, f32::max)
            .max(1e-6);
        self.buckets
            .iter()
            .map(|&v| ((v / max_peak).clamp(0.0, 1.0) * 255.0).round() as u8)
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overlap_records_unmixed_packets_and_dropping_cancels_pending_scan() {
        let mut collector = WaveformCollector::new(0.0, 2.0);
        collector.record_next(&[[0.25; 2]; 100], 100);
        collector.record_next(&[[0.5; 2]; 100], 100);
        let peaks = collector.finish().unwrap();
        assert_eq!(peaks[0], 128);
        assert_eq!(peaks[128], 255);
        let cancelled = Arc::new(AtomicBool::new(false));
        collector.preview_done = Some(cancelled.clone());
        drop(collector);
        assert!(cancelled.load(Ordering::Acquire));
    }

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
        assert!(sought.take_progressive().is_some());
        // Immediate second call is throttled.
        sought.record(2.0, &[[0.75, 0.75]; 100], 100);
        assert!(sought.take_progressive().is_none());
        // Sought tracks never emit a complete cacheable waveform.
        assert!(sought.finish().is_none());
    }
}
