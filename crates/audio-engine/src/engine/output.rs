use super::Engine;
use crate::{
    model::{AudioError, Settings},
    output::Output,
    pcm_buffer::PcmProducer,
    worker::Target,
};
use std::{
    sync::{atomic::Ordering, mpsc::Sender, Arc, Mutex},
    time::{Duration, Instant},
};

impl Engine {
    pub fn visualizer_samples(
        &self,
    ) -> Result<Option<crate::model::VisualizerSamples>, AudioError> {
        #[cfg(any(target_os = "windows", target_os = "macos"))]
        return self.clock.visualizer.read(
            self.clock.generation.load(Ordering::Acquire),
            self.output.as_ref().map_or(0, |output| output.rate),
        );

        #[cfg(not(any(target_os = "windows", target_os = "macos")))]
        Ok(None)
    }

    pub(super) fn apply_settings(&mut self, settings: Settings) -> Result<(), AudioError> {
        settings.validate()?;
        let changed = self
            .settings
            .as_ref()
            .map(|_| self.current_settings())
            .transpose()?
            .is_none_or(|old| {
                old.device_id != settings.device_id
                    || old.exclusive != settings.exclusive
                    || old.sample_rate != settings.sample_rate
            });
        let rate = settings.sample_rate.or(if settings.exclusive {
            self.source_rate
        } else {
            None
        });
        if changed || self.output.is_none() || (rate.is_some() && self.output_request != rate) {
            self.replace_output(&settings, rate)?;
        }
        self.store_settings(settings)
    }

    pub(super) fn store_settings(&mut self, settings: Settings) -> Result<(), AudioError> {
        settings.validate()?;
        let gain = if settings.muted {
            0.0
        } else {
            f64::from(settings.volume / 100.0)
        };
        self.clock.gain.store(gain.to_bits(), Ordering::Release);
        self.clock
            .fade
            .store(settings.fade_on_pause, Ordering::Release);
        match &self.settings {
            Some(current) => {
                *current
                    .lock()
                    .map_err(|_| AudioError("Audio settings poisoned".into()))? = settings
            }
            None => self.settings = Some(Arc::new(Mutex::new(settings))),
        }
        Ok(())
    }

    pub(super) fn replace_output(
        &mut self,
        settings: &Settings,
        rate: Option<u32>,
    ) -> Result<(), AudioError> {
        self.output_request = rate;
        self.output = None;
        self.producer = None;
        if settings.exclusive && rate.is_none() {
            return Ok(());
        }
        self.output_id += 1;
        self.clock.failed.store(false, Ordering::Release);
        self.clock.route_changed.store(false, Ordering::Release);
        let (output, producer) = Output::open(
            settings.device_id.as_deref(),
            rate,
            settings.exclusive,
            self.clock.clone(),
            self.output_id,
        )?;
        self.output = Some(output);
        self.producer = Some(producer);
        Ok(())
    }

    pub(super) fn prepare_output(
        &mut self,
        rate: u32,
        response: Sender<Result<Target, AudioError>>,
    ) {
        self.source_rate = Some(rate);
        let result = self
            .current_settings()
            .and_then(|settings| self.apply_settings(settings))
            .and_then(|()| {
                let output_rate = self
                    .output
                    .as_ref()
                    .ok_or_else(|| AudioError("Audio output is unavailable".into()))?
                    .rate;
                let producer = self.take_producer()?;
                Ok(Target::new(
                    output_rate,
                    producer,
                    self.producer_return_tx.clone(),
                ))
            });
        if let Err(error) = &result {
            self.error = Some(error.0.clone());
            self.pause(true);
        }
        let _ = response.send(result);
    }

    fn take_producer(&mut self) -> Result<PcmProducer, AudioError> {
        for returned in self.producer_return_rx.try_iter() {
            if returned.output_id() == self.output_id {
                self.producer = Some(returned);
            }
        }
        if let Some(producer) = self.producer.take() {
            return Ok(producer);
        }
        let deadline = Instant::now() + Duration::from_millis(500);
        while Instant::now() < deadline {
            self.clock.producer_signal.notify();
            let remaining = deadline.saturating_duration_since(Instant::now());
            match self
                .producer_return_rx
                .recv_timeout(remaining.min(Duration::from_millis(25)))
            {
                Ok(returned) if returned.output_id() == self.output_id => return Ok(returned),
                Ok(_) => continue,
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
        Err(AudioError("Audio buffer is unavailable".into()))
    }
}
