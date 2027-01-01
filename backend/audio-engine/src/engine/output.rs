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

const PAUSE_SUSPEND_GRACE: Duration = Duration::from_millis(120);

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

    pub fn visualizer_samples_raw(
        &self,
    ) -> Result<Option<crate::model::RawVisualizerSamples>, AudioError> {
        #[cfg(any(target_os = "windows", target_os = "macos"))]
        return self.clock.visualizer.read_raw(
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
        let start_playing = !self.clock.paused.load(Ordering::Acquire)
            && self.track.is_some()
            && !self.is_playback_ended();
        let (output, producer) = Output::open(
            settings.device_id.as_deref(),
            rate,
            settings.exclusive,
            start_playing,
            self.clock.clone(),
            self.output_id,
        )?;
        self.pause_idle_since = None;
        self.clock
            .paused_silent
            .store(!start_playing, Ordering::Release);
        self.output = Some(output);
        self.producer = Some(producer);
        Ok(())
    }

    pub fn needs_poll(&self) -> bool {
        if self
            .preview_poll_until
            .is_some_and(|deadline| Instant::now() < deadline)
        {
            return true;
        }
        let Some(output) = &self.output else {
            return false;
        };
        if !output.supports_idle_suspend() || !output.is_running() {
            return false;
        }
        self.clock.paused.load(Ordering::Acquire) || self.is_playback_ended()
    }

    pub(super) fn is_playback_ended(&self) -> bool {
        self.complete
            && self.clock.produced.load(Ordering::Acquire)
                <= self.clock.consumed.load(Ordering::Acquire)
    }

    pub(super) fn ensure_output_running(&mut self) {
        if self.clock.paused.load(Ordering::Acquire)
            || self.track.is_none()
            || self.error.is_some()
            || self.is_playback_ended()
        {
            return;
        }
        let Some(output) = &mut self.output else {
            return;
        };
        if !output.supports_idle_suspend() || output.is_running() {
            return;
        }
        if let Err(error) = output.set_running(true) {
            eprintln!("Audio output resume failed: {error}");
            self.clock.failed.store(true, Ordering::Release);
        }
    }

    pub(super) fn sync_stream_state(&mut self, now: Instant) {
        let paused = self.clock.paused.load(Ordering::Acquire);
        let ended = self.is_playback_ended();
        let paused_silent = self.clock.paused_silent.load(Ordering::Acquire);
        let generation = self.generation;
        let can_play = !paused && !ended && self.track.is_some() && self.error.is_none();

        let Some(output) = &mut self.output else {
            self.pause_idle_since = None;
            return;
        };
        if !output.supports_idle_suspend() {
            self.pause_idle_since = None;
            return;
        }

        if output.is_running() {
            if (paused && paused_silent) || ended {
                let since = *self.pause_idle_since.get_or_insert(now);
                if now.saturating_duration_since(since) >= PAUSE_SUSPEND_GRACE {
                    if let Err(error) = output.set_running(false) {
                        eprintln!("Audio output pause failed: {error}");
                        self.clock.failed.store(true, Ordering::Release);
                    }
                    self.pause_idle_since = None;
                }
            } else {
                self.pause_idle_since = None;
            }
            return;
        }

        self.pause_idle_since = None;
        if can_play {
            self.ensure_output_running();
        } else {
            output.discard_stale_if_paused(generation);
        }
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
