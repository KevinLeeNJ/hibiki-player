use super::{smart::Outro, AudioError, Job, Pipeline, TransitionMode, START_WATERMARK_MS};
use std::sync::atomic::{AtomicBool, Ordering};

// Keep a small amount of processed audio ahead of the device. Streams need
// their jitter buffer, and large device periods need at least two callbacks.
fn dsp_lead(rate: u32, buffered: bool, latency: f64) -> usize {
    let minimum_ms = if buffered { 80 } else { START_WATERMARK_MS };
    let seconds = (minimum_ms as f64 / 1000.0).max(2.0 * latency);
    (seconds * f64::from(rate)).ceil() as usize
}

impl Job {
    pub(super) fn wait_for_dsp(&mut self, buffered: bool) -> bool {
        let latency = f64::from_bits(self.clock.latency.load(Ordering::Relaxed));
        let target = self.target.as_mut().expect("prepared audio output");
        let lead = dsp_lead(target.rate, buffered, latency);
        target
            .producer_mut()
            .wait_for_dsp(lead, self.generation, &self.cancel, &self.clock)
    }

    pub(super) fn process_packet(
        &mut self,
        raw: &[[f32; 2]],
        rate: u32,
        pipeline: &mut Pipeline,
        outro: &mut Outro,
        position: &mut f64,
        fully_buffered: &AtomicBool,
    ) -> Result<(), AudioError> {
        // Large lossless packets can span hundreds of milliseconds at half speed.
        for chunk in raw.chunks((rate as usize / 50).max(1)) {
            let buffered = fully_buffered.load(Ordering::Acquire);
            if !self.wait_for_dsp(buffered) {
                break;
            }
            let settings = self.current_settings()?;
            if settings.transition.mode == TransitionMode::Smart {
                outro.observe(chunk, rate);
            } else {
                *outro = Outro::default();
            }
            if pipeline.timing_changed(&settings) {
                let (tail, speed) = pipeline.finish()?;
                if !self.write(&tail, position, speed, buffered)? {
                    break;
                }
            }
            let frames = pipeline.process(chunk, false, &settings)?;
            if !self.write(&frames, position, settings.speed, buffered)? {
                break;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dsp_lead_uses_time_not_sample_count_and_respects_device_and_stream_reserves() {
        assert_eq!(dsp_lead(48_000, true, 0.005), 3_840);
        assert_eq!(dsp_lead(384_000, true, 0.0), 30_720);
        assert_eq!(dsp_lead(48_000, true, 0.1), 9_600);
        assert_eq!(dsp_lead(44_100, false, 0.005), 22_050);
    }
}
