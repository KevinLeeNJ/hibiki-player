//! Fit two loudness clusters to the last 12 seconds of decoded audio. Analysis
//! runs on the decoder worker, before gain, EQ, tempo changes or device volume.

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
}
