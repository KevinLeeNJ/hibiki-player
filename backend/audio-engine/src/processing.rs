use crate::{
    effects::Effects,
    loudness::LoudnessMeter,
    model::{AudioError, Settings},
    replay_gain::Tags,
    resample::Converter,
    tempo::Tempo,
};

pub(crate) struct Pipeline {
    converter: Converter,
    tempo: Option<Tempo>,
    effects: Effects,
    loudness: Option<LoudnessMeter>,
    settings: Settings,
    input_rate: u32,
    rate: u32,
    gain_db: f32,
    replay_gain: Tags,
}

impl Pipeline {
    pub fn new(
        input_rate: u32,
        rate: u32,
        settings: Settings,
        gain_db: f32,
        replay_gain: Tags,
    ) -> Result<Self, AudioError> {
        let converter = Converter::new(
            input_rate,
            rate,
            if settings.preserve_pitch {
                1.0
            } else {
                settings.speed
            },
        )?;
        let tempo = (settings.preserve_pitch && settings.speed != 1.0)
            .then(|| Tempo::new(rate, settings.speed));
        let loudness = (settings.replay_gain.enabled() && !replay_gain.has_gain())
            .then(|| LoudnessMeter::new(input_rate))
            .flatten();
        let initial_rg_db = settings.replay_gain.gain_db(replay_gain, None);
        let effects = Effects::new(rate, &settings, gain_db + initial_rg_db)?;
        Ok(Self {
            converter,
            tempo,
            effects,
            loudness,
            settings,
            input_rate,
            rate,
            gain_db,
            replay_gain,
        })
    }

    pub fn take_cacheable_loudness(&mut self, finished: bool) -> Option<(f32, f32)> {
        self.loudness.as_mut()?.take_cacheable(finished)
    }

    pub fn timing_changed(&self, settings: &Settings) -> bool {
        settings.speed != self.settings.speed
            || settings.preserve_pitch != self.settings.preserve_pitch
    }

    // Resampling and pitch preservation both retain input. Drain it with its
    // original clock step before replacing the pipeline on a live rate change.
    pub fn finish(&mut self) -> Result<(Vec<[f32; 2]>, f64), AudioError> {
        let settings = self.settings.clone();
        Ok((self.process(&[], true, &settings)?, settings.speed))
    }

    pub fn process(
        &mut self,
        input: &[[f32; 2]],
        finish: bool,
        settings: &Settings,
    ) -> Result<Vec<[f32; 2]>, AudioError> {
        if self.timing_changed(settings) {
            *self = Self::new(
                self.input_rate,
                self.rate,
                settings.clone(),
                self.gain_db,
                self.replay_gain,
            )?;
        }
        let rebuild = settings.equalizer != self.settings.equalizer
            || settings.compressor != self.settings.compressor;
        if rebuild || settings.replay_gain != self.settings.replay_gain {
            if settings.replay_gain.enabled() != self.settings.replay_gain.enabled()
                && !self.replay_gain.has_gain()
            {
                self.loudness = settings
                    .replay_gain
                    .enabled()
                    .then(|| LoudnessMeter::new(self.input_rate))
                    .flatten();
            }
            let measured = self
                .loudness
                .as_ref()
                .and_then(LoudnessMeter::last_measurement);
            let rg_db = settings.replay_gain.gain_db(self.replay_gain, measured);
            if rebuild {
                self.effects = Effects::new(self.rate, settings, self.gain_db + rg_db)?;
            } else {
                self.effects
                    .set_target_gain_db(settings, self.gain_db + rg_db);
            }
            self.settings = settings.clone();
        }
        if let Some(meter) = &mut self.loudness {
            if let Some(measured) = meter.process(input) {
                let rg_db = settings
                    .replay_gain
                    .gain_db(self.replay_gain, Some(measured));
                self.effects
                    .set_target_gain_db(settings, self.gain_db + rg_db);
            }
        }
        let output = self.converter.process(input, finish)?;
        let mut output = if let Some(tempo) = &mut self.tempo {
            let mut stretched = if output.is_empty() {
                Vec::new()
            } else {
                tempo.process(&output)
            };
            if finish {
                stretched.extend(tempo.finish());
            }
            stretched
        } else {
            output
        };
        self.effects.process(&mut output);
        Ok(output)
    }
}
