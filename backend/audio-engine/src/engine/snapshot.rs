use super::{Engine, PendingCommit};
use crate::model::{AudioError, Snapshot};
use crate::worker::Update;
use std::sync::atomic::Ordering;

impl Engine {
    pub fn snapshot(&mut self) -> Snapshot {
        self.drain_updates();
        self.settle_commit();
        self.recover_if_needed();
        self.sync_stream_state(std::time::Instant::now());
        let position = match self.audible_position() {
            Ok(position) => position,
            Err(error) => {
                self.error = Some(error.0);
                self.pause(true);
                0.0
            }
        };
        let paused = self.clock.paused.load(Ordering::Acquire);
        let duration = self.track.as_ref().map_or(0.0, |track| track.duration);
        let empty = self.clock.produced.load(Ordering::Acquire)
            <= self.clock.consumed.load(Ordering::Acquire);
        let ended = self.complete && empty;
        Snapshot {
            instance_id: self.track.as_ref().map(|t| t.instance_id.clone()),
            queue_revision: self.track.as_ref().map_or(0, |t| t.queue_revision),
            position,
            duration,
            paused,
            buffering: self.track.is_some()
                && !self.complete
                && (!self.clock.started.load(Ordering::Acquire)
                    || self.clock.starved.load(Ordering::Acquire)
                    || self.recovery.is_some()),
            ended,
            error: self.error.clone(),
            underruns: self
                .output
                .as_ref()
                .map_or(0, |o| o.clock.underruns.load(Ordering::Relaxed)),
            endpoint_buffer_empty: self
                .output
                .as_ref()
                .map_or(0, |o| o.clock.endpoint_buffer_empty.load(Ordering::Relaxed)),
            low_endpoint_padding: self
                .output
                .as_ref()
                .map_or(0, |o| o.clock.low_endpoint_padding.load(Ordering::Relaxed)),
            max_callback_gap_ms: self.output.as_ref().map_or(0.0, |o| {
                o.clock.max_callback_gap_us.load(Ordering::Relaxed) as f64 / 1000.0
            }),
            recoveries: self.clock.recoveries.load(Ordering::Relaxed),
            sample_rate: self.output.as_ref().map_or(0, |o| o.rate),
            source_sample_rate: self.source_rate.unwrap_or(0),
            #[cfg(any(target_os = "windows", target_os = "macos"))]
            output: self.output.as_ref().map(|output| output.diagnostics()),
            transition_rate_mismatch: self.transition_rate_mismatch(),
            output_latency_ms: self.output.as_ref().map_or(0.0, |o| {
                f64::from_bits(o.clock.latency.load(Ordering::Relaxed)) * 1000.0
            }),
        }
    }

    fn transition_rate_mismatch(&self) -> bool {
        self.next_source_rate
            .zip(self.source_rate)
            .is_some_and(|(next, current)| {
                self.current_settings()
                    .is_ok_and(|settings| settings.transition_rate_mismatch(current, next))
            })
    }

    pub(super) fn settle_commit(&mut self) {
        let Some(pending) = self.pending_commit.take() else {
            return;
        };
        if self.clock.consumed.load(Ordering::Acquire) <= pending.consumed_at {
            self.pending_commit = Some(pending);
            return;
        }
        if self
            .prepared_track
            .as_ref()
            .is_some_and(|track| track.instance_id == pending.track.instance_id)
        {
            self.prepared_track = None;
        }
        self.track = Some(pending.track);
        self.source_rate = Some(pending.source_rate);
        self.next_source_rate = None;
    }

    pub(super) fn audible_position(&self) -> Result<f64, AudioError> {
        let position = f64::from_bits(self.clock.position.load(Ordering::Acquire));
        if self.clock.consumed.load(Ordering::Acquire) == 0 {
            return Ok(position);
        }
        let speed = self.current_settings()?.speed;
        Ok(
            (position - f64::from_bits(self.clock.latency.load(Ordering::Relaxed)) * speed)
                .max(0.0),
        )
    }

    pub(super) fn drain_updates(&mut self) {
        let Some(updates) = self.updates.take() else {
            return;
        };
        while let Ok(update) = updates.try_recv() {
            match update {
                Update::SourceRate(rate, response) => self.prepare_output(rate, response),
                Update::Duration(generation, duration)
                    if generation == self.generation && duration > 0.0 =>
                {
                    if let Some(track) = &mut self.track {
                        track.duration = duration;
                    }
                }
                Update::NextSourceRate(sequence, rate) if sequence == self.prefetch_sequence => {
                    self.next_source_rate = Some(rate);
                }
                Update::Complete(generation) if generation == self.generation => {
                    self.complete = true
                }
                Update::Committed(generation, track, consumed_at, source_rate)
                    if generation == self.generation =>
                {
                    self.pending_commit = Some(PendingCommit {
                        track,
                        consumed_at,
                        source_rate,
                    });
                }
                Update::Waveform(update) => {
                    if !update.partial
                        && self
                            .track
                            .as_ref()
                            .is_some_and(|track| track.instance_id == update.instance_id)
                    {
                        self.preview_poll_until = None;
                    }
                    self.pending_waveforms.push(update);
                }
                Update::Loudness(update) => {
                    self.pending_loudness.push(update);
                }
                Update::Error(generation, message) if generation == self.generation => {
                    self.error = Some(message);
                    self.pause(true);
                }
                _ => {}
            }
        }
        self.updates = Some(updates);
    }
}
