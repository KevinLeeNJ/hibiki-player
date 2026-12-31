#[derive(Default)]
pub struct GainRamp {
    pub value: f32,
    target: f32,
    step: f32,
    remaining: u32,
    paused: bool,
    generation: u64,
    last_samples: [f32; 2],
    underrun_active: bool,
    underrun_fade_out: u32,
    underrun_fade_in: u32,
}

impl GainRamp {
    pub fn target(&mut self, target: f32, paused: bool, fade: bool, rate: u32) {
        if target != self.target {
            let seconds = if fade && paused != self.paused {
                // Keep pause/resume responsive even with device buffering.
                0.060
            } else {
                0.005
            };
            self.remaining = (rate as f32 * seconds).max(1.0) as u32;
            self.step = (target - self.value) / self.remaining as f32;
            self.target = target;
        }
        self.paused = paused;
    }

    /// A pause fade belongs to the audio that was playing. Audio from a new position or track
    /// must wait in silence instead of being heard through it.
    pub fn enter(&mut self, generation: u64) {
        if generation != self.generation {
            self.reset_underrun();
            if self.paused {
                self.remaining = 0;
                self.value = self.target;
            }
        }
        self.generation = generation;
    }

    pub fn next(&mut self) -> f32 {
        if self.remaining > 0 {
            self.remaining -= 1;
            self.value = if self.remaining == 0 {
                self.target
            } else {
                self.value + self.step
            };
        }
        self.value
    }

    pub fn shape_sample(&mut self, samples: [f32; 2], rate: u32) -> [f32; 2] {
        let fade = underrun_fade_frames(rate);
        if self.underrun_active {
            self.underrun_active = false;
            self.underrun_fade_out = 0;
            self.underrun_fade_in = fade;
        }
        let shaped = if self.underrun_fade_in > 0 {
            let scale = (fade - self.underrun_fade_in + 1) as f32 / fade as f32;
            self.underrun_fade_in -= 1;
            [samples[0] * scale, samples[1] * scale]
        } else {
            samples
        };
        self.last_samples = shaped;
        shaped
    }

    pub fn shape_underrun(&mut self, rate: u32) -> [f32; 2] {
        let fade = underrun_fade_frames(rate);
        if !self.underrun_active {
            self.underrun_active = true;
            self.underrun_fade_in = 0;
            self.underrun_fade_out = fade;
        }
        if self.underrun_fade_out > 0 {
            self.underrun_fade_out -= 1;
            let scale = self.underrun_fade_out as f32 / fade as f32;
            [self.last_samples[0] * scale, self.last_samples[1] * scale]
        } else {
            self.last_samples = [0.0, 0.0];
            [0.0, 0.0]
        }
    }

    pub fn reset_underrun(&mut self) {
        self.last_samples = [0.0, 0.0];
        self.underrun_active = false;
        self.underrun_fade_out = 0;
        self.underrun_fade_in = 0;
    }
}

fn underrun_fade_frames(rate: u32) -> u32 {
    (rate / 500).max(1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_fades_reach_exact_gain_and_can_be_interrupted() {
        let mut ramp = GainRamp::default();
        ramp.target(1.0, false, false, 48000);
        for _ in 0..240 {
            ramp.next();
        }
        assert_eq!(ramp.value, 1.0);
        ramp.target(0.0, true, true, 48000);
        for _ in 0..1440 {
            ramp.next();
        }
        assert!((ramp.value - 0.5).abs() < 0.001);
        ramp.target(0.25, false, true, 48000);
        for _ in 0..2880 {
            ramp.next();
        }
        assert_eq!(ramp.value, 0.25);
        ramp.target(0.0, true, true, 48000);
        for _ in 0..2880 {
            ramp.next();
        }
        assert_eq!(ramp.value, 0.0);
    }
}
