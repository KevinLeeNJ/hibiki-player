use super::Engine;
use crate::{media::MediaConnection, model::AudioError};
use std::{
    sync::atomic::Ordering,
    time::{Duration, Instant},
};

const RETRY_INTERVAL: Duration = Duration::from_millis(500);
const RETRY_WINDOW: Duration = Duration::from_secs(15);

#[derive(Clone, Copy)]
pub(super) enum Recovery {
    Suspended,
    Waiting {
        next_attempt: Instant,
        deadline: Instant,
    },
}

impl Recovery {
    fn waiting(now: Instant) -> Self {
        Self::Waiting {
            next_attempt: now,
            deadline: now + RETRY_WINDOW,
        }
    }
}

impl Engine {
    pub fn set_suspended(&mut self, suspended: bool) -> Result<(), AudioError> {
        self.drain_updates();
        self.settle_commit();
        match (suspended, self.recovery) {
            (true, Some(_)) => self.recovery = Some(Recovery::Suspended),
            (true, None) if self.has_unfinished_track() => {
                self.begin_recovery(Recovery::Suspended)?;
            }
            (false, Some(Recovery::Suspended)) => {
                self.recovery = Some(Recovery::waiting(Instant::now()));
            }
            _ => {}
        }
        Ok(())
    }

    pub(super) fn recover_if_needed(&mut self) {
        let now = Instant::now();
        let output_changed = self.clock.route_changed.swap(false, Ordering::AcqRel);
        let output_failed = self.clock.failed.load(Ordering::Acquire);
        if self.recovery.is_none() && self.output.is_some() && (output_changed || output_failed) {
            if self.has_unfinished_track() {
                if let Err(error) = self.begin_recovery(Recovery::waiting(now)) {
                    self.error = Some(error.0);
                    self.pause(true);
                    return;
                }
            } else {
                // Drop idle output binding so the next load/seek opens the updated default device.
                self.output = None;
                self.producer = None;
            }
        }
        self.retry_recovery(now, Self::reopen_output);
    }

    fn has_unfinished_track(&self) -> bool {
        self.track.is_some()
            && self.error.is_none()
            && !(self.complete
                && self.clock.produced.load(Ordering::Acquire)
                    <= self.clock.consumed.load(Ordering::Acquire))
    }

    fn begin_recovery(&mut self, recovery: Recovery) -> Result<(), AudioError> {
        self.clock.recoveries.fetch_add(1, Ordering::Relaxed);
        self.output = None;
        self.settle_commit();
        let position = self.audible_position()?;
        self.cancel.cancel();
        self.prefetch_cancel.cancel();
        self.active_download.mark_ready();
        self.clock.producer_signal.notify();
        self.producer = None;
        self.updates = None;
        self.nexts = None;
        self.seeks = None;
        self.pending_commit = None;
        self.next_source_rate = None;
        self.complete = false;
        self.generation += 1;
        self.clock.begin(self.generation, position);
        self.recovery = Some(recovery);
        Ok(())
    }

    fn retry_recovery(
        &mut self,
        now: Instant,
        restart: impl FnOnce(&mut Self) -> Result<(), AudioError>,
    ) {
        let Some(Recovery::Waiting {
            next_attempt,
            deadline,
        }) = self.recovery
        else {
            return;
        };
        if now < next_attempt {
            return;
        }
        if let Err(error) = restart(self) {
            if now >= deadline {
                self.recovery = None;
                eprintln!("Audio output recovery failed: {error}");
                self.error =
                    Some("Audio output could not be recovered. Check the selected device.".into());
                self.pause(true);
            } else if self.recovery.is_some() {
                self.recovery = Some(Recovery::Waiting {
                    deadline,
                    next_attempt: (now + RETRY_INTERVAL).min(deadline),
                });
            } else {
                self.error = Some(error.0);
                self.pause(true);
            }
        }
    }

    fn reopen_output(&mut self) -> Result<(), AudioError> {
        let settings = self.current_settings()?;
        let track = self
            .track
            .clone()
            .ok_or_else(|| AudioError("No track to recover".into()))?;
        let rate = settings.sample_rate.or(if settings.exclusive {
            self.source_rate
        } else {
            None
        });
        if settings.exclusive && rate.is_none() {
            check_output_device(settings.device_id.as_deref())?;
        }
        self.replace_output(&settings, rate)?;
        let next = self.prepared_track.clone();
        let position = self.audible_position()?;
        let paused = self.clock.paused.load(Ordering::Acquire);
        self.start_track(
            track,
            position,
            paused,
            settings,
            MediaConnection::Recovering,
        )?;
        if next.is_some() {
            self.prepare_next(next)?;
        }
        Ok(())
    }
}

fn check_output_device(id: Option<&str>) -> Result<(), AudioError> {
    let selected = id.filter(|id| !id.is_empty() && *id != "default" && *id != "auto");
    let devices =
        crate::platform::list_output_devices().map_err(|error| AudioError(error.to_string()))?;
    if devices
        .iter()
        .any(|device| selected.map_or(device.is_default, |id| device.id == id))
    {
        Ok(())
    } else {
        Err(AudioError("Selected output device is unavailable".into()))
    }
}

#[cfg(test)]
mod tests;
