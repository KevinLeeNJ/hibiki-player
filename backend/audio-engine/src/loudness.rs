use biquad::{Biquad, Coefficients, DirectForm1, ToHertz, Type};

const REPLAY_GAIN_TARGET_LUFS: f32 = -18.0;
const ABSOLUTE_GATE_LUFS: f64 = -70.0;
const RELATIVE_GATE_OFFSET_LU: f64 = -10.0;
const BLOCK_HOP_MS: usize = 100;
const WINDOW_HOPS: usize = 4; // 400ms EBU R128 gating block
const MIN_LIVE_BLOCKS: usize = 4; // ~0.4s of non-silent audio before live adjustment
const MIN_CACHE_BLOCKS: usize = 80; // ~8s of non-silent audio for steady cache write
const MIN_FINISH_CACHE_BLOCKS: usize = 20; // ~2s for short tracks that finish naturally
const MAX_STORED_BLOCKS: usize = 6000; // ~10 minutes cap to bound memory

/// Real-time ITU-R BS.1770 / EBU R128 stereo loudness meter using K-weighting biquads.
pub(crate) struct LoudnessMeter {
    shelf: [DirectForm1<f32>; 2],
    highpass: [DirectForm1<f32>; 2],
    hop_frames: usize,
    hop_accum: f64,
    hop_count: usize,
    recent_hops: [f64; WINDOW_HOPS],
    recent_idx: usize,
    recent_filled: usize,
    block_energies: Vec<f64>,
    sample_peak: f32,
    last_gain_db: Option<f32>,
    provisional_emitted: bool,
    final_emitted: bool,
}

impl LoudnessMeter {
    pub fn new(sample_rate: u32) -> Option<Self> {
        let rate = sample_rate.max(8_000) as f32;
        let shelf_freq = 1681.9744_f32.min(rate * 0.45);
        let shelf_coeff = Coefficients::<f32>::from_params(
            Type::HighShelf(4.0),
            rate.hz(),
            shelf_freq.hz(),
            0.7071752,
        )
        .ok()?;
        let hp_coeff =
            Coefficients::<f32>::from_params(Type::HighPass, rate.hz(), 38.13547.hz(), 0.500327)
                .ok()?;
        let hop_frames = ((sample_rate as usize) * BLOCK_HOP_MS / 1000).max(1);
        Some(Self {
            shelf: [DirectForm1::new(shelf_coeff), DirectForm1::new(shelf_coeff)],
            highpass: [DirectForm1::new(hp_coeff), DirectForm1::new(hp_coeff)],
            hop_frames,
            hop_accum: 0.0,
            hop_count: 0,
            recent_hops: [0.0; WINDOW_HOPS],
            recent_idx: 0,
            recent_filled: 0,
            block_energies: Vec::with_capacity(256),
            sample_peak: 0.0,
            last_gain_db: None,
            provisional_emitted: false,
            final_emitted: false,
        })
    }

    /// Feeds stereo PCM frames and returns updated `(track_gain_db, sample_peak)` whenever
    /// a new EBU R128 gating block completes and enough audio has been observed.
    pub fn process(&mut self, frames: &[[f32; 2]]) -> Option<(f32, f32)> {
        let mut updated = false;
        for &[l, r] in frames {
            self.sample_peak = self.sample_peak.max(l.abs().max(r.abs()));
            let kl = self.highpass[0].run(self.shelf[0].run(l)) as f64;
            let kr = self.highpass[1].run(self.shelf[1].run(r)) as f64;
            self.hop_accum += kl * kl + kr * kr;
            self.hop_count += 1;
            if self.hop_count >= self.hop_frames {
                let hop_mean = self.hop_accum / (self.hop_count as f64);
                self.hop_accum = 0.0;
                self.hop_count = 0;
                self.push_hop(hop_mean);
                updated = true;
            }
        }
        if !updated || self.block_energies.len() < MIN_LIVE_BLOCKS {
            return None;
        }
        let gain_db = self.compute_gain_db()?;
        self.last_gain_db = Some(gain_db);
        Some((gain_db, self.effective_peak()))
    }

    /// Returns a provisional cacheable `(track_gain_db, sample_peak)` once enough non-silent
    /// audio has played, and emits a final full-track measurement once when playback finishes.
    pub fn take_cacheable(&mut self, finished: bool) -> Option<(f32, f32)> {
        if finished {
            if self.final_emitted || self.block_energies.len() < MIN_FINISH_CACHE_BLOCKS {
                return None;
            }
            let gain_db = self.compute_gain_db()?;
            self.last_gain_db = Some(gain_db);
            self.provisional_emitted = true;
            self.final_emitted = true;
            return Some((gain_db, self.effective_peak()));
        }
        if self.provisional_emitted || self.block_energies.len() < MIN_CACHE_BLOCKS {
            return None;
        }
        let gain_db = self.compute_gain_db()?;
        self.last_gain_db = Some(gain_db);
        self.provisional_emitted = true;
        Some((gain_db, self.effective_peak()))
    }

    pub fn last_measurement(&self) -> Option<(f32, f32)> {
        self.last_gain_db.map(|g| (g, self.effective_peak()))
    }

    fn effective_peak(&self) -> f32 {
        self.sample_peak.clamp(0.001, 2.0)
    }

    fn push_hop(&mut self, hop_mean: f64) {
        self.recent_hops[self.recent_idx] = hop_mean;
        self.recent_idx = (self.recent_idx + 1) % WINDOW_HOPS;
        if self.recent_filled < WINDOW_HOPS {
            self.recent_filled += 1;
        }
        if self.recent_filled < WINDOW_HOPS {
            return;
        }
        let block_energy = self.recent_hops.iter().sum::<f64>() / (WINDOW_HOPS as f64);
        if block_energy > 0.0 {
            let lufs = -0.691 + 10.0 * block_energy.log10();
            if lufs > ABSOLUTE_GATE_LUFS && self.block_energies.len() < MAX_STORED_BLOCKS {
                self.block_energies.push(block_energy);
            }
        }
    }

    fn compute_gain_db(&self) -> Option<f32> {
        if self.block_energies.is_empty() {
            return None;
        }
        let avg_abs = self.block_energies.iter().sum::<f64>() / (self.block_energies.len() as f64);
        if avg_abs <= 0.0 {
            return None;
        }
        let rel_gate_lufs = -0.691 + 10.0 * avg_abs.log10() + RELATIVE_GATE_OFFSET_LU;
        let rel_gate_energy = 10.0_f64.powf((rel_gate_lufs + 0.691) / 10.0);

        let mut rel_sum = 0.0_f64;
        let mut rel_count = 0usize;
        for &e in &self.block_energies {
            if e >= rel_gate_energy {
                rel_sum += e;
                rel_count += 1;
            }
        }
        let gated_energy = if rel_count > 0 {
            rel_sum / (rel_count as f64)
        } else {
            avg_abs
        };
        if gated_energy <= 0.0 {
            return None;
        }
        let integrated_lufs = (-0.691 + 10.0 * gated_energy.log10()) as f32;
        Some((REPLAY_GAIN_TARGET_LUFS - integrated_lufs).clamp(-24.0, 24.0))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sine_frames(sample_rate: u32, freq: f32, amp: f32, seconds: f32) -> Vec<[f32; 2]> {
        let count = (sample_rate as f32 * seconds) as usize;
        (0..count)
            .map(|i| {
                let s =
                    (2.0 * std::f32::consts::PI * freq * i as f32 / sample_rate as f32).sin() * amp;
                [s, s]
            })
            .collect()
    }

    #[test]
    fn loud_sine_gets_negative_gain_and_quiet_sine_gets_positive_gain() {
        let mut loud = LoudnessMeter::new(48_000).unwrap();
        let (loud_gain, loud_peak) = loud
            .process(&sine_frames(48_000, 1000.0, 0.9, 2.5))
            .expect("loud measurement");
        assert!(loud_gain < -10.0, "expected attenuation, got {loud_gain}");
        assert!((loud_peak - 0.9).abs() < 0.02);

        let mut quiet = LoudnessMeter::new(48_000).unwrap();
        let (quiet_gain, _) = quiet
            .process(&sine_frames(48_000, 1000.0, 0.05, 2.5))
            .expect("quiet measurement");
        assert!(quiet_gain > 5.0, "expected boost, got {quiet_gain}");
        assert!(loud.take_cacheable(true).is_some());
        assert!(loud.take_cacheable(true).is_none());
    }

    #[test]
    fn provisional_cache_updates_with_final_full_track_measurement() {
        let mut meter = LoudnessMeter::new(48_000).unwrap();
        // 9s quiet intro -> triggers provisional cache
        meter.process(&sine_frames(48_000, 1000.0, 0.08, 9.0));
        let (provisional_gain, provisional_peak) = meter
            .take_cacheable(false)
            .expect("provisional measurement after 8s");
        assert!(meter.take_cacheable(false).is_none());

        // Loud chorus follows -> final measurement at track end should refine gain and peak
        meter.process(&sine_frames(48_000, 1000.0, 0.85, 6.0));
        let (final_gain, final_peak) = meter
            .take_cacheable(true)
            .expect("final full-track measurement");
        assert!(
            final_gain < provisional_gain - 5.0,
            "expected final gain ({final_gain}) to attenuate more than provisional ({provisional_gain})"
        );
        assert!(final_peak > provisional_peak + 0.5);
        assert!(meter.take_cacheable(true).is_none());
    }

    #[test]
    fn silence_never_produces_measurement() {
        let mut meter = LoudnessMeter::new(44_100).unwrap();
        let silent = vec![[0.0_f32, 0.0]; 44_100 * 3];
        assert!(meter.process(&silent).is_none());
        assert!(meter.take_cacheable(true).is_none());
    }
}
