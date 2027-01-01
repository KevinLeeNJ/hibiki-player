//! A bounded envelope and spectral summary over source PCM, independent of
//! volume, EQ, playback speed and device sample rate.
mod rhythm;
mod spectrum;
#[cfg(test)]
mod tests;

use serde::{Deserialize, Serialize};
use spectrum::Spectrum;

const STEPS_PER_SECOND: u32 = 25;
const LIMIT: usize = 15_000;
const EDGE: usize = 8 * STEPS_PER_SECOND as usize;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum AnalysisMode {
    Live,
    Preview,
    Lyrics,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TransitionHints {
    pub bpm: f32,
    pub confidence: f32,
    pub intro_ms: u32,
    pub outro_ms: u32,
    pub intro_energy: f32,
    pub outro_energy: f32,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioFeatures {
    #[serde(flatten)]
    pub hints: TransitionHints,
    pub timbre: [f32; 8],
    pub chroma: [f32; 12],
    pub rhythm: [f32; 8],
    pub energy: f32,
    pub dynamics: f32,
    pub step_ms: u32,
    pub onsets: Vec<u8>,
}

pub struct WaveformUpdate {
    pub instance_id: String,
    pub peaks: Vec<u8>,
    pub partial: bool,
    pub features: Option<Box<AudioFeatures>>,
}

pub(crate) struct Analyzer {
    spectrum: Spectrum,
    levels: Vec<f32>,
    beats: Vec<f32>,
    flux: Option<Vec<f32>>,
    power: f64,
    window: usize,
    remaining: usize,
    rate: u32,
}

impl Analyzer {
    pub fn new(rate: u32, duration: f64, lyrics: bool) -> Option<Box<Self>> {
        if !(8_000..=384_000).contains(&rate) || !(2.0..=600.0).contains(&duration) {
            return None;
        }
        let capacity = ((duration * 25.0).ceil() as usize + 2).min(LIMIT);
        let window = (rate / STEPS_PER_SECOND) as usize;
        Some(Box::new(Self {
            spectrum: Spectrum::new(),
            levels: Vec::with_capacity(capacity),
            beats: Vec::with_capacity(capacity),
            flux: lyrics.then(|| Vec::with_capacity(capacity)),
            power: 0.0,
            window,
            remaining: window,
            rate,
        }))
    }

    pub fn record(&mut self, mut frames: &[[f32; 2]]) {
        while !frames.is_empty() && self.levels.len() < LIMIT {
            let (part, rest) = frames.split_at(self.remaining.min(frames.len()));
            self.spectrum
                .push(part, self.window - self.remaining, self.window);
            self.power += part
                .iter()
                .map(|[l, r]| f64::from(l * l + r * r))
                .sum::<f64>();
            self.remaining -= part.len();
            frames = rest;
            if self.remaining == 0 {
                let power = self.power / (2 * self.window) as f64;
                let level = (10.0 * power.max(1e-9).log10()) as f32;
                self.levels.push(level);
                let (beat, middle) = self.spectrum.finish_window(self.window);
                self.beats.push(beat);
                if let Some(flux) = &mut self.flux {
                    flux.push(middle);
                }
                self.power = 0.0;
                // Round only the boundaries, so odd sample rates cannot accumulate drift.
                let n = self.levels.len() as u64;
                let rate = u64::from(self.rate);
                self.window = (((n + 1) * rate / 25) - (n * rate / 25)) as usize;
                self.remaining = self.window;
            }
        }
    }

    pub fn finish(self, duration: f64) -> Option<AudioFeatures> {
        let n = self.levels.len();
        if n < 50 || (n as f64 * 0.04 - duration).abs() > 0.15 {
            return None;
        }
        let mut quantiles = self.levels.clone();
        let loud = *quantiles
            .select_nth_unstable_by(n * 9 / 10, f32::total_cmp)
            .1;
        if loud < -65.0 {
            return None;
        }
        let soft = *quantiles.select_nth_unstable_by(n / 10, f32::total_cmp).1;
        let (bpm, confidence, rhythm) = rhythm::estimate(&self.beats);
        let (intro_ms, intro_energy) = edge(self.levels.iter().copied(), loud);
        let (outro_ms, outro_energy) = edge(self.levels.iter().rev().copied(), loud);
        let (timbre, chroma) = self.spectrum.summary();
        Some(AudioFeatures {
            hints: TransitionHints {
                bpm,
                confidence,
                intro_ms,
                outro_ms,
                intro_energy,
                outro_energy,
            },
            timbre,
            chroma,
            rhythm,
            step_ms: 40,
            energy: energy(self.levels.iter().sum::<f32>() / n as f32),
            dynamics: ((loud - soft) / 48.0).clamp(0.0, 1.0),
            onsets: self.flux.map_or_else(Vec::new, quantize),
        })
    }
}

fn energy(db: f32) -> f32 {
    ((db + 60.0) / 60.0).clamp(0.0, 1.0)
}

fn edge(levels: impl Iterator<Item = f32> + Clone, loud: f32) -> (u32, f32) {
    let quiet = levels
        .clone()
        .take(EDGE)
        .take_while(|v| *v < loud - 10.0)
        .count();
    let mean = levels.take(25).sum::<f32>() / 25.0;
    (quiet as u32 * 40, energy(mean))
}

fn quantize(values: Vec<f32>) -> Vec<u8> {
    let max = values.iter().copied().fold(1e-6, f32::max);
    values
        .into_iter()
        .map(|v| (255.0 * v / max).round() as u8)
        .collect()
}

fn normalize<const N: usize>(mut values: [f32; N]) -> [f32; N] {
    let norm = values.iter().map(|v| v * v).sum::<f32>().sqrt().max(1e-9);
    for v in &mut values {
        *v = (*v / norm).clamp(0.0, 1.0);
    }
    values
}
