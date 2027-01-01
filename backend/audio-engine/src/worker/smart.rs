//! Fit two loudness clusters to the last 12 seconds of decoded audio. Analysis
//! runs on the decoder worker, before gain, EQ, tempo changes or device volume.

use crate::analysis::TransitionHints;

const HISTORY: usize = 120;
const QUIET_WINDOWS: usize = 5;

#[derive(Default)]
pub(super) struct Outro {
    levels: std::collections::VecDeque<f32>,
    power: f64,
    samples: usize,
}

impl Outro {
    pub(super) fn observe(&mut self, mut frames: &[[f32; 2]], rate: u32) {
        let window = (rate as usize / 10).max(1);
        while !frames.is_empty() {
            let (part, rest) = frames.split_at((window - self.samples).min(frames.len()));
            self.power += part
                .iter()
                .map(|[l, r]| f64::from(l * l + r * r))
                .sum::<f64>();
            self.samples += part.len();
            frames = rest;
            if self.samples == window {
                let power = self.power / (2 * window) as f64;
                if self.levels.len() == HISTORY {
                    self.levels.pop_front();
                }
                self.levels.push_back(10.0 * power.max(1e-9).log10() as f32);
                self.samples = 0;
                self.power = 0.0;
            }
        }
    }

    pub(super) fn overlap(&self, remaining: f64, next_duration: f64) -> Option<f64> {
        // Keep short tracks intact and leave the next track room to play solo.
        if !(0.5..=8.0).contains(&remaining)
            || next_duration < remaining * 2.0
            || self.levels.len() < 40
        {
            return None;
        }
        let (quiet, loud) = self.clusters()?;
        if loud < -55.0 || loud - quiet < 9.0 {
            return None;
        }
        let threshold = ((quiet + loud) * 0.5).min(loud - 9.0);
        self.levels
            .iter()
            .rev()
            .take(QUIET_WINDOWS)
            .all(|&db| db <= threshold)
            .then_some(remaining)
    }

    pub(super) fn plan(
        &self,
        remaining: f64,
        next_duration: f64,
        current: Option<&TransitionHints>,
        incoming: Option<&TransitionHints>,
    ) -> Option<f64> {
        // A dip followed by a louder coda is not a safe exit. The offline
        // envelope supplies a hard limit; the live detector still has veto.
        let tail = current.map_or(8.0, |data| f64::from(data.outro_ms) / 1000.0);
        if remaining > tail.min(8.0) {
            return None;
        }
        if let Some(next) = incoming {
            if remaining > mix_window(current, next, tail) {
                return None;
            }
        }
        self.overlap(remaining, next_duration)
    }

    // One-dimensional k-means, initialized at the extrema and bounded even for
    // noisy material. Uniform or silent recordings have no distinct outro.
    fn clusters(&self) -> Option<(f32, f32)> {
        let mut low = self.levels.iter().copied().reduce(f32::min)?;
        let mut high = self.levels.iter().copied().reduce(f32::max)?;
        for _ in 0..6 {
            let split = (low + high) * 0.5;
            let mut sums = [0.0; 2];
            let mut counts = [0; 2];
            for &db in &self.levels {
                let group = usize::from(db > split);
                sums[group] += db;
                counts[group] += 1;
            }
            if counts.contains(&0) {
                return None;
            }
            low = sums[0] / counts[0] as f32;
            high = sums[1] / counts[1] as f32;
        }
        Some((low, high))
    }
}

// Keep exposed attacks short. With reliable, similar tempi, end the
// overlap a whole number of incoming beats after the intro. No time stretch.
fn mix_window(current: Option<&TransitionHints>, next: &TransitionHints, tail: f64) -> f64 {
    let intro = f64::from(next.intro_ms) / 1000.0;
    let jump = current.map_or(0.0, |song| (next.intro_energy - song.outro_energy).max(0.0));
    let budget = (5.0 - 4.0 * f64::from(jump)).clamp(1.0, 5.0);
    let limit = tail.min(intro + budget).min(8.0);
    let Some(song) = current else {
        return limit;
    };
    if song.confidence.min(next.confidence) < 0.35 || song.bpm < 50.0 || next.bpm < 50.0 {
        return limit;
    }
    let ratio = song.bpm / next.bpm;
    let compatible = [0.5, 1.0, 2.0]
        .iter()
        .any(|r| (ratio / r - 1.0).abs() < 0.08);
    if !compatible {
        return limit.min(intro + 1.5);
    }
    let beat = 60.0 / f64::from(next.bpm);
    let beats = ((limit - intro) / beat).floor();
    if beats < 1.0 {
        return limit;
    }
    (intro + beats * beat).max(0.5).min(limit)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn play(outro: &mut Outro, amplitude: f32, windows: usize) {
        // Deliberately unaligned decoder packet boundaries and opposite phase stereo.
        let frames = vec![[amplitude, -amplitude]; windows * 800];
        for packet in frames.chunks(333) {
            outro.observe(packet, 8000);
        }
    }

    #[test]
    fn starts_at_the_sustained_drop_instead_of_a_fixed_time() {
        for (peak, left) in [(0.5, 6.0), (0.025, 2.0)] {
            let mut outro = Outro::default();
            play(&mut outro, peak, 140);
            assert_eq!(outro.overlap(7.0, 90.0), None);
            play(&mut outro, peak / 8.0, 4);
            assert_eq!(outro.overlap(left + 0.1, 90.0), None);
            play(&mut outro, peak / 8.0, 1);
            assert_eq!(outro.overlap(left, 90.0), Some(left));
        }
    }

    #[test]
    fn ignores_short_dips_and_guarded_transitions() {
        let mut outro = Outro::default();
        play(&mut outro, 0.4, 68);
        play(&mut outro, 0.01, 3);
        play(&mut outro, 0.4, 1);
        assert_eq!(outro.overlap(6.0, 90.0), None);
        play(&mut outro, 0.01, 7);
        assert_eq!(outro.overlap(8.1, 90.0), None);
        assert_eq!(outro.overlap(0.3, 90.0), None);
        assert_eq!(outro.overlap(4.0, 0.0), None);
        assert_eq!(outro.overlap(4.0, 5.0), None);
        assert_eq!(outro.overlap(4.0, 90.0), Some(4.0));
    }

    #[test]
    fn insufficient_history_or_noise_floor_does_not_trigger_a_fade() {
        let mut outro = Outro::default();
        play(&mut outro, 0.4, 10);
        play(&mut outro, 0.0, 5);
        assert_eq!(outro.overlap(2.0, 90.0), None);
        play(&mut outro, 0.0001, HISTORY);
        play(&mut outro, 0.0, 8);
        assert_eq!(outro.overlap(2.0, 90.0), None);
    }

    #[test]
    fn full_envelope_vetoes_a_quiet_break_before_the_last_chorus() {
        let mut outro = Outro::default();
        play(&mut outro, 0.8, 100);
        play(&mut outro, 0.01, 8);
        let track = TransitionHints {
            outro_ms: 1200,
            ..Default::default()
        };
        assert_eq!(outro.plan(3.0, 140.0, Some(&track), None), None);
        assert_eq!(outro.plan(1.0, 140.0, Some(&track), None), Some(1.0));
        assert_eq!(outro.plan(3.0, 140.0, None, None), Some(3.0));
    }

    #[test]
    fn incoming_attack_tempo_and_intro_set_the_overlap_limit() {
        let current = TransitionHints {
            outro_ms: 6000,
            bpm: 120.0,
            confidence: 0.9,
            ..Default::default()
        };
        let mut next = TransitionHints {
            intro_energy: 0.8,
            ..current
        };
        assert_eq!(mix_window(Some(&current), &next, 6.0), 1.5);
        next.intro_ms = 2000;
        assert_eq!(mix_window(Some(&current), &next, 6.0), 3.5);
        next.bpm = 90.0;
        next.intro_energy = 0.1;
        assert_eq!(mix_window(Some(&current), &next, 6.0), 3.5);
        next.confidence = 0.1;
        assert_eq!(mix_window(Some(&current), &next, 6.0), 6.0);
    }
}
