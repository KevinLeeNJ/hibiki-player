use crate::model::AudioError;
use rubato::{
    Resampler, SincFixedIn, SincInterpolationParameters, SincInterpolationType, WindowFunction,
};

const BLOCK: usize = 1024;

pub struct Converter {
    resampler: Option<SincFixedIn<f32>>,
    pending: Vec<[f32; 2]>,
    pending_read: usize,
    input_scratch: [Vec<f32>; 2],
    output_scratch: [Vec<f32>; 2],
    trim: usize,
    produced: usize,
    input: usize,
    ratio: f64,
}

impl Converter {
    pub fn new(input_rate: u32, output_rate: u32, speed: f64) -> Result<Self, AudioError> {
        let ratio = f64::from(output_rate) / f64::from(input_rate) / speed;
        let resampler = if (ratio - 1.0).abs() < f64::EPSILON {
            None
        } else {
            let parameters = SincInterpolationParameters {
                sinc_len: 128,
                f_cutoff: 0.95,
                oversampling_factor: 128,
                interpolation: SincInterpolationType::Linear,
                window: WindowFunction::BlackmanHarris2,
            };
            Some(
                SincFixedIn::new(ratio, 1.0, parameters, BLOCK, 2)
                    .map_err(|e| AudioError(e.to_string()))?,
            )
        };
        let trim = resampler.as_ref().map_or(0, Resampler::output_delay);
        let max_out = resampler.as_ref().map_or(0, Resampler::output_frames_max);
        let input_scratch = if resampler.is_some() {
            [vec![0.0; BLOCK], vec![0.0; BLOCK]]
        } else {
            [Vec::new(), Vec::new()]
        };
        let output_scratch = if resampler.is_some() {
            [vec![0.0; max_out], vec![0.0; max_out]]
        } else {
            [Vec::new(), Vec::new()]
        };
        Ok(Self {
            resampler,
            pending: Vec::new(),
            pending_read: 0,
            input_scratch,
            output_scratch,
            trim,
            produced: 0,
            input: 0,
            ratio,
        })
    }

    pub fn process(
        &mut self,
        frames: &[[f32; 2]],
        finish: bool,
    ) -> Result<Vec<[f32; 2]>, AudioError> {
        self.input += frames.len();
        if self.resampler.is_none() {
            return Ok(frames.to_vec());
        }
        self.pending.extend_from_slice(frames);
        let target_total = (self.input as f64 * self.ratio).round() as usize;
        let estimated = ((frames.len() as f64 * self.ratio).ceil() as usize).saturating_add(BLOCK);
        let mut output = Vec::with_capacity(estimated);
        while self.pending.len() - self.pending_read >= BLOCK
            || (finish && (self.pending_read < self.pending.len() || self.produced < target_total))
        {
            let available = self.pending.len() - self.pending_read;
            let take = available.min(BLOCK);
            for (index, frame) in self.pending[self.pending_read..self.pending_read + take]
                .iter()
                .enumerate()
            {
                self.input_scratch[0][index] = frame[0];
                self.input_scratch[1][index] = frame[1];
            }
            if take < BLOCK {
                self.input_scratch[0][take..BLOCK].fill(0.0);
                self.input_scratch[1][take..BLOCK].fill(0.0);
            }
            self.pending_read += take;
            if self.pending_read == self.pending.len() {
                self.pending.clear();
                self.pending_read = 0;
            } else if self.pending_read >= 8192 {
                self.pending.drain(..self.pending_read);
                self.pending_read = 0;
            }
            let (_, written) = self
                .resampler
                .as_mut()
                .expect("resampler")
                .process_into_buffer(&self.input_scratch, &mut self.output_scratch, None)
                .map_err(|e| AudioError(e.to_string()))?;
            for index in 0..written {
                if self.trim > 0 {
                    self.trim -= 1;
                    continue;
                }
                if finish && self.produced >= target_total {
                    break;
                }
                output.push([self.output_scratch[0][index], self.output_scratch[1][index]]);
                self.produced += 1;
            }
        }
        Ok(output)
    }
}
