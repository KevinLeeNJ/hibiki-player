use dsp_core::{
    fft::RealFft,
    window::{Window, WindowKind},
};

const SIZE: usize = 512;
const BINS: usize = SIZE / 2;
const SAMPLES: usize = 320;
const BIN_HZ: f32 = 8_000.0 / SIZE as f32;

// Average source frames into 320 samples per 40 ms, then zero pad to 512.
// Scratch space is allocated once, outside the render callback.
pub(super) struct Spectrum {
    fft: RealFft,
    window: Window,
    input: [f64; SIZE],
    bins: [f64; SIZE + 2],
    previous: [f32; BINS],
    bands: [f32; 8],
    chroma: [f32; 12],
}

impl Spectrum {
    pub fn new() -> Self {
        Self {
            fft: RealFft::new(SIZE).expect("fixed FFT size"),
            window: Window::new(WindowKind::Hann, SAMPLES, true, 0.0).expect("fixed Hann window"),
            input: [0.0; SIZE],
            bins: [0.0; SIZE + 2],
            previous: [0.0; BINS],
            bands: [0.0; 8],
            chroma: [0.0; 12],
        }
    }

    pub fn push(&mut self, part: &[[f32; 2]], offset: usize, window: usize) {
        // Integrate over each output bin. Split boundary samples in proportion
        // to coverage, so 44.1 kHz input won't alternate between 5x and 6x gain.
        let mut phase = offset * SAMPLES;
        let mut bin = phase / window;
        phase %= window;
        for [l, r] in part {
            let sample = f64::from(0.6 * l + 0.4 * r);
            phase += SAMPLES;
            if phase < window {
                self.input[bin] += sample;
            } else {
                phase -= window;
                let next = sample * phase as f64 / SAMPLES as f64;
                self.input[bin] += sample - next;
                bin += 1;
                if phase > 0 {
                    self.input[bin] += next;
                }
            }
        }
    }

    pub fn finish_window(&mut self, window: usize) -> (f32, f32) {
        self.window
            .process(&mut self.input[..SAMPLES])
            .expect("fixed window size");
        self.fft
            .forward(&mut self.input, &mut self.bins)
            .expect("fixed FFT buffers");
        self.input.fill(0.0);
        let mut beat = 0.0;
        let mut middle = 0.0;
        let scale = SAMPLES as f32 / window as f32;
        let mut magnitude = [0.0; BINS];
        for (k, bin) in self
            .bins
            .as_chunks::<2>()
            .0
            .iter()
            .enumerate()
            .take(BINS)
            .skip(2)
        {
            let v = (bin[0] * bin[0] + bin[1] * bin[1]).sqrt() as f32 * scale;
            magnitude[k] = v;
            let rise = (v - self.previous[k]).max(0.0);
            beat += rise;
            if (13..=255).contains(&k) {
                middle += rise;
            }
            let band = [5, 10, 20, 40, 80, 160, 208].partition_point(|&edge| edge <= k);
            self.bands[band] += v * v;
        }
        self.add_pitches(&magnitude);
        self.previous = magnitude;
        (beat, middle)
    }

    fn add_pitches(&mut self, magnitude: &[f32; BINS]) {
        for k in 10..192 {
            let [left, center, right] = [magnitude[k - 1], magnitude[k], magnitude[k + 1]];
            if center <= left || center <= right || center < 0.005 {
                continue;
            }
            let delta = (right - left) * 0.5 / (2.0 * center - left - right);
            let hz = (k as f32 + delta) * BIN_HZ;
            let pitch = (69.0 + 12.0 * (hz / 440.0).log2()).round() as usize;
            self.chroma[pitch % 12] += center;
        }
    }

    pub fn summary(self) -> ([f32; 8], [f32; 12]) {
        (
            super::normalize(self.bands.map(f32::sqrt)),
            super::normalize(self.chroma),
        )
    }
}
