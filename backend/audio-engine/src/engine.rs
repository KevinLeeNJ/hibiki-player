mod output;
mod recovery;
mod snapshot;
#[cfg(test)]
mod tests;
#[cfg(test)]
pub(crate) use tests::settings as test_settings;

use crate::{
    media::{DownloadGate, HttpClient, MediaConnection},
    model::{AudioError, Settings, Track},
    output::{Clock, Output},
    pcm_buffer::PcmProducer,
    prefetch::{self, NextMessage},
    worker::{Job, SeekRequest, Update},
};
use std::sync::{
    atomic::Ordering,
    mpsc::{self, Receiver, Sender},
    Arc, Mutex,
};
use tokio_util::sync::CancellationToken;

pub struct Engine {
    clock: Arc<Clock>,
    source_rate: Option<u32>,
    next_source_rate: Option<u32>,
    output_request: Option<u32>,
    runtime: Arc<tokio::runtime::Runtime>,
    http_client: HttpClient,
    active_download: Arc<DownloadGate>,
    output_id: u64,
    output: Option<Output>,
    producer: Option<PcmProducer>,
    producer_return_tx: Sender<PcmProducer>,
    producer_return_rx: Receiver<PcmProducer>,
    settings: Option<Arc<Mutex<Settings>>>,
    track: Option<Track>,
    prepared_track: Option<Track>,
    recovery: Option<recovery::Recovery>,
    cancel: CancellationToken,
    prefetch_cancel: CancellationToken,
    prefetch_sequence: u64,
    updates: Option<Receiver<Update>>,
    seeks: Option<Sender<SeekRequest>>,
    nexts: Option<Sender<NextMessage>>,
    pending_commit: Option<PendingCommit>,
    pending_waveforms: Vec<crate::analysis::WaveformUpdate>,
    pending_loudness: Vec<crate::model::LoudnessUpdate>,
    preview_poll_until: Option<std::time::Instant>,
    generation: u64,
    pause_idle_since: Option<std::time::Instant>,
    complete: bool,
    error: Option<String>,
}

struct PendingCommit {
    track: Track,
    consumed_at: u64,
    source_rate: u32,
}

impl Engine {
    pub fn new() -> Result<Self, AudioError> {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .map_err(|e| AudioError(e.to_string()))?;
        let http_client = HttpClient::new()?;
        let (producer_return_tx, producer_return_rx) = mpsc::channel();
        let clock = Arc::new(Clock::default());
        clock.paused.store(true, Ordering::Release);
        clock.paused_silent.store(true, Ordering::Release);
        Ok(Self {
            clock,
            source_rate: None,
            next_source_rate: None,
            output_request: None,
            runtime: Arc::new(runtime),
            http_client,
            active_download: DownloadGate::ready(),
            output_id: 0,
            output: None,
            producer: None,
            producer_return_tx,
            producer_return_rx,
            settings: None,
            track: None,
            prepared_track: None,
            recovery: None,
            cancel: CancellationToken::new(),
            prefetch_cancel: CancellationToken::new(),
            prefetch_sequence: 0,
            updates: None,
            seeks: None,
            nexts: None,
            pending_commit: None,
            pending_waveforms: Vec::new(),
            pending_loudness: Vec::new(),
            preview_poll_until: None,
            generation: 0,
            pause_idle_since: None,
            complete: false,
            error: None,
        })
    }

    pub fn load(
        &mut self,
        track: Track,
        start: f64,
        paused: bool,
        settings: Settings,
    ) -> Result<(), AudioError> {
        settings.validate()?;
        validate_track(&track, start)?;
        if self.recovery.is_some() {
            self.store_settings(settings)?;
            self.track = Some(track);
            self.prepared_track = None;
            self.source_rate = None;
            self.pause(paused);
            self.clock.begin(self.generation, start);
            return Ok(());
        }
        self.start_track(track, start, paused, settings, MediaConnection::Initial)
    }

    fn start_track(
        &mut self,
        track: Track,
        start: f64,
        paused: bool,
        settings: Settings,
        media_connection: MediaConnection,
    ) -> Result<(), AudioError> {
        self.cancel.cancel();
        self.prefetch_cancel.cancel();
        self.active_download.mark_ready();
        self.clock.producer_signal.notify();
        self.source_rate = None;
        self.next_source_rate = None;
        self.clock.paused.store(paused, Ordering::Release);
        self.clock.paused_silent.store(false, Ordering::Release);
        self.pause_idle_since = None;
        self.apply_settings(settings)?;
        self.recovery = None;
        self.prepared_track = None;
        self.cancel = CancellationToken::new();
        self.prefetch_cancel = CancellationToken::new();
        self.active_download = DownloadGate::new_pending();
        self.generation += 1;
        self.complete = false;
        self.error = None;
        self.pending_commit = None;
        self.clock.begin(self.generation, start);
        let (sender, receiver) = mpsc::channel();
        let (seek_sender, seeks) = mpsc::channel();
        let (next_sender, nexts) = mpsc::channel();
        let job = Job {
            track: track.clone(),
            media_connection,
            http_client: self.http_client.clone(),
            download_gate: Arc::clone(&self.active_download),
            generation: self.generation,
            start,
            target: None,
            settings: self.settings.as_ref().expect("settings").clone(),
            clock: self.clock.clone(),
            cancel: self.cancel.clone(),
            updates: sender,
            seeks,
            nexts,
            runtime: self.runtime.clone(),
        };
        std::thread::Builder::new()
            .name("audio-decode".into())
            .spawn(move || job.run())
            .map_err(|e| AudioError(e.to_string()))?;
        // A paused load normally stops polling as soon as the PCM buffer is ready.
        // Allow the asynchronous overview to arrive without keeping idle streams awake.
        self.preview_poll_until = track
            .waveform_preview
            .then(|| std::time::Instant::now() + std::time::Duration::from_secs(3));
        self.track = Some(track);
        self.updates = Some(receiver);
        self.seeks = Some(seek_sender);
        self.nexts = Some(next_sender);
        if !paused {
            self.ensure_output_running();
        } else if let Some(output) = &self.output {
            output.discard_stale_if_paused(self.generation);
        }
        Ok(())
    }

    pub fn prepare_next(&mut self, track: Option<Track>) -> Result<(), AudioError> {
        if let Some(track) = &track {
            validate_track(track, 0.0)?;
        }
        if self.recovery.is_some() {
            self.prepared_track = track;
            return Ok(());
        }
        let nexts = self
            .nexts
            .as_ref()
            .ok_or_else(|| AudioError("Audio worker is unavailable".into()))?;
        self.prefetch_cancel.cancel();
        self.prefetch_cancel = CancellationToken::new();
        self.prefetch_sequence += 1;
        self.next_source_rate = None;
        let sequence = self.prefetch_sequence;
        nexts
            .send(NextMessage::Cancel { sequence })
            .map_err(|_| AudioError("Audio worker is unavailable".into()))?;
        self.prepared_track = track.clone();
        if let Some(track) = track {
            prefetch::spawn(
                &self.runtime,
                track,
                self.prefetch_cancel.clone(),
                self.http_client.clone(),
                Arc::clone(&self.active_download),
                nexts.clone(),
                sequence,
            );
        }
        Ok(())
    }

    pub fn configure(&mut self, settings: Settings) -> Result<(), AudioError> {
        let changed_device = self.settings.is_some() && {
            let old = self.current_settings()?;
            old.device_id != settings.device_id
                || old.sample_rate != settings.sample_rate
                || old.exclusive != settings.exclusive
        };
        self.drain_updates();
        self.settle_commit();
        if self.recovery.is_some() {
            return self.store_settings(settings);
        }
        if changed_device {
            if let Some(track) = self.track.clone() {
                let position = self.audible_position()?;
                let paused = self.clock.paused.load(Ordering::Acquire);
                return self.load(track, position, paused, settings);
            }
        }
        self.apply_settings(settings)
    }

    pub fn seek(&mut self, position: f64) -> Result<(), AudioError> {
        if let Some(pending) = self.pending_commit.take() {
            self.track = Some(pending.track);
            self.source_rate = Some(pending.source_rate);
        }
        let track = self
            .track
            .as_ref()
            .ok_or_else(|| AudioError("No loaded track".into()))?;
        validate_track(track, position)?;
        if self.recovery.is_some() {
            self.clock.begin(self.generation, position);
            return Ok(());
        }
        let seeks = self
            .seeks
            .clone()
            .ok_or_else(|| AudioError("Audio worker is unavailable".into()))?;
        self.generation += 1;
        self.complete = false;
        self.error = None;
        self.pause_idle_since = None;
        self.clock.begin(self.generation, position);
        self.clock.producer_signal.notify();
        if let Some(output) = &self.output {
            output.discard_stale_if_paused(self.generation);
        }
        if !self.clock.paused.load(Ordering::Acquire) {
            self.ensure_output_running();
        }
        seeks
            .send(SeekRequest {
                generation: self.generation,
                position,
            })
            .map_err(|_| AudioError("Audio worker is unavailable".into()))
    }

    pub fn pause(&mut self, paused: bool) {
        self.clock.paused.store(paused, Ordering::Release);
        self.pause_idle_since = None;
        if paused {
            let running = self.output.as_ref().is_some_and(Output::is_running);
            self.clock.paused_silent.store(!running, Ordering::Release);
        } else {
            self.clock.paused_silent.store(false, Ordering::Release);
            self.ensure_output_running();
        }
    }

    pub fn stop(&mut self) {
        self.cancel.cancel();
        self.prefetch_cancel.cancel();
        self.active_download.mark_ready();
        self.clock.producer_signal.notify();
        self.pause(true);
        self.pause_idle_since = None;
        self.clock.paused_silent.store(true, Ordering::Release);
        self.generation += 1;
        self.track = None;
        self.preview_poll_until = None;
        self.prepared_track = None;
        self.recovery = None;
        self.pending_commit = None;
        self.updates = None;
        self.seeks = None;
        self.nexts = None;
        self.output = None;
        self.producer = None;
        self.complete = false;
        self.error = None;
        self.source_rate = None;
        self.next_source_rate = None;
        self.clock
            .generation
            .store(self.generation, Ordering::Release);
    }

    pub fn take_waveforms(&mut self) -> Vec<crate::analysis::WaveformUpdate> {
        std::mem::take(&mut self.pending_waveforms)
    }

    pub fn take_loudness_updates(&mut self) -> Vec<crate::model::LoudnessUpdate> {
        std::mem::take(&mut self.pending_loudness)
    }

    fn current_settings(&self) -> Result<Settings, AudioError> {
        self.settings
            .as_ref()
            .ok_or_else(|| AudioError("Audio settings are unavailable".into()))?
            .lock()
            .map(|settings| settings.clone())
            .map_err(|_| AudioError("Audio settings poisoned".into()))
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        self.cancel.cancel();
        self.prefetch_cancel.cancel();
    }
}

fn validate_track(track: &Track, start: f64) -> Result<(), AudioError> {
    if track.instance_id.is_empty()
        || track.instance_id.len() > 128
        || track.url.len() > 16384
        || !start.is_finite()
        || start < 0.0
        || !track.duration.is_finite()
        || track.duration < 0.0
        || !track.gain_db.is_finite()
        || !(-60.0..=30.0).contains(&track.gain_db)
    {
        return Err(AudioError("Invalid audio track".into()));
    }
    Ok(())
}
