mod live;
mod smart;
mod transition;

use crate::{
    decoder::DecoderStream,
    media::{DownloadGate, HttpClient, MediaConnection, NetworkMedia},
    model::{AudioError, Settings, Track, TransitionMode},
    output::Clock,
    pcm_buffer::PcmProducer,
    prefetch::{NextMessage, PreparedNext},
    processing::Pipeline,
    waveform::WaveformCollector,
};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc::{Receiver, RecvTimeoutError, Sender},
    Arc, Mutex,
};
use std::time::Duration;
use tokio_util::sync::CancellationToken;
use transition::{Overlap, Step};

const START_WATERMARK_MS: u64 = 500;

pub enum Update {
    SourceRate(u32, Sender<Result<Target, AudioError>>),
    Duration(u64, f64),
    NextSourceRate(u64, u32),
    Complete(u64),
    Committed(u64, Track, u64, u32),
    Waveform(crate::analysis::WaveformUpdate),
    Loudness(crate::model::LoudnessUpdate),
    Error(u64, String),
}

pub struct SeekRequest {
    pub generation: u64,
    pub position: f64,
}

pub struct Job {
    pub track: Track,
    pub media_connection: MediaConnection,
    pub http_client: HttpClient,
    pub download_gate: Arc<DownloadGate>,
    pub generation: u64,
    pub start: f64,
    pub target: Option<Target>,
    pub settings: Arc<Mutex<Settings>>,
    pub clock: Arc<Clock>,
    pub cancel: CancellationToken,
    pub updates: Sender<Update>,
    pub seeks: Receiver<SeekRequest>,
    pub nexts: Receiver<NextMessage>,
    pub runtime: Arc<tokio::runtime::Runtime>,
}

pub struct Target {
    pub rate: u32,
    producer: Option<PcmProducer>,
    return_tx: Sender<PcmProducer>,
}

impl Target {
    pub fn new(rate: u32, producer: PcmProducer, return_tx: Sender<PcmProducer>) -> Self {
        Self {
            rate,
            producer: Some(producer),
            return_tx,
        }
    }

    pub fn producer_mut(&mut self) -> &mut PcmProducer {
        self.producer.as_mut().expect("active audio producer")
    }
}

impl Drop for Target {
    fn drop(&mut self) {
        if let Some(producer) = self.producer.take() {
            let _ = self.return_tx.send(producer);
        }
    }
}

struct Playback {
    decoder: DecoderStream,
    pipeline: Pipeline,
    waveform: WaveformCollector,
    outro: smart::Outro,
    fully_buffered: Arc<AtomicBool>,
    position: f64,
    finished: bool,
}

pub(crate) fn start_watermark_frames(rate: u32, fully_buffered: bool) -> u64 {
    if fully_buffered {
        1
    } else {
        (u64::from(rate) * START_WATERMARK_MS / 1000).max(1)
    }
}

impl Job {
    pub fn run(mut self) {
        crate::platform::configure_decode_thread_priority();
        if let Err(error) = self.decode() {
            if !self.cancel.is_cancelled() {
                let generation = self.clock.generation.load(Ordering::Acquire);
                let _ = self.updates.send(Update::Error(generation, error.0));
            }
        }
        self.download_gate.mark_ready();
    }

    fn decode(&mut self) -> Result<(), AudioError> {
        let mut playback = self.open()?;
        self.report_duration(playback.decoder.duration)?;
        let mut pending: Option<PreparedNext> = None;
        let mut overlap: Option<Overlap> = None;
        let mut sequence = 0u64;
        while !self.cancel.is_cancelled() {
            self.receive_next(&mut sequence, &mut pending, &mut overlap)?;
            if let Some(request) = self.next_seek(&playback)? {
                if request.generation != self.clock.generation.load(Ordering::Acquire) {
                    continue;
                }
                overlap = None;
                self.seek_to(&mut playback, request)?;
            }
            if let Some(mut active) = overlap.take() {
                if !self.wait_for_dsp(playback.fully_buffered.load(Ordering::Acquire)) {
                    continue;
                }
                if matches!(
                    self.current_settings()?.transition.mode,
                    TransitionMode::Crossfade | TransitionMode::Smart
                ) {
                    match active.pump(self, &mut playback)? {
                        Step::Continue => overlap = Some(active),
                        Step::Commit => self.commit(&mut playback, active)?,
                        Step::Abort => {}
                    }
                }
                continue;
            }
            if playback.finished || self.generation != self.clock.generation.load(Ordering::Acquire)
            {
                continue;
            }
            self.try_arm(&playback, &mut pending, &mut overlap)?;
            if overlap.is_none() {
                self.decode_next(&mut playback, &mut pending)?;
            }
        }
        Ok(())
    }

    fn open(&mut self) -> Result<Playback, AudioError> {
        let media = self.runtime.block_on(async {
            tokio::select! {
                result = NetworkMedia::open(
                    &self.track.url,
                    self.cancel.clone(),
                    self.media_connection,
                    &self.http_client,
                    Some(Arc::clone(&self.download_gate)),
                ) => result,
                _ = self.cancel.cancelled() => Err(AudioError("Cancelled".into())),
            }
        })?;
        let fully_buffered = media.fully_buffered_flag();
        let preview = media.preview_source(self.track.waveform_preview);
        let decoder = media.open_decoder(self.start, &self.cancel, false)?;
        self.prepare_output(decoder.rate)?;
        let pipeline = Pipeline::new(
            decoder.rate,
            self.target().rate,
            self.current_settings()?,
            self.track.gain_db,
            decoder.replay_gain.or(self.track.replay_gain),
        )?;
        let waveform_duration = if decoder.duration > 0.0 {
            decoder.duration
        } else {
            self.track.duration
        };
        let rate = decoder.rate;
        Ok(Playback {
            decoder,
            pipeline,
            waveform: WaveformCollector::new(self.start, waveform_duration).with_preview(
                self,
                &self.track,
                preview,
                rate,
            ),
            outro: Default::default(),
            fully_buffered,
            position: self.start,
            finished: false,
        })
    }

    fn prepare_output(&mut self, source_rate: u32) -> Result<(), AudioError> {
        let (sender, response) = std::sync::mpsc::channel();
        self.updates
            .send(Update::SourceRate(source_rate, sender))
            .map_err(|_| AudioError("Audio control closed".into()))?;
        while !self.cancel.is_cancelled() {
            match response.recv_timeout(Duration::from_millis(20)) {
                Ok(target) => {
                    self.target = Some(target?);
                    break;
                }
                Err(RecvTimeoutError::Timeout) => continue,
                Err(RecvTimeoutError::Disconnected) => {
                    return Err(AudioError("Audio output preparation closed".into()))
                }
            }
        }
        if self.cancel.is_cancelled() {
            return Err(AudioError("Cancelled".into()));
        }
        Ok(())
    }

    fn next_seek(&self, playback: &Playback) -> Result<Option<SeekRequest>, AudioError> {
        let timeout = if playback.finished
            || self.generation != self.clock.generation.load(Ordering::Acquire)
        {
            Duration::from_millis(20)
        } else {
            Duration::ZERO
        };
        match self.seeks.recv_timeout(timeout) {
            Ok(mut request) => {
                for newer in self.seeks.try_iter() {
                    request = newer;
                }
                Ok(Some(request))
            }
            Err(RecvTimeoutError::Timeout) => Ok(None),
            Err(RecvTimeoutError::Disconnected) => Err(AudioError("Audio control closed".into())),
        }
    }

    fn seek_to(&mut self, playback: &mut Playback, request: SeekRequest) -> Result<(), AudioError> {
        self.generation = request.generation;
        playback.waveform.invalidate();
        playback.outro = Default::default();
        playback.decoder.seek(request.position)?;
        playback.pipeline = Pipeline::new(
            playback.decoder.rate,
            self.target().rate,
            self.current_settings()?,
            self.track.gain_db,
            playback.decoder.replay_gain.or(self.track.replay_gain),
        )?;
        playback.position = request.position;
        playback.finished = false;
        self.report_duration(playback.decoder.duration)
    }

    fn receive_next(
        &self,
        sequence: &mut u64,
        pending: &mut Option<PreparedNext>,
        overlap: &mut Option<Overlap>,
    ) -> Result<(), AudioError> {
        while let Ok(message) = self.nexts.try_recv() {
            match message {
                NextMessage::Cancel { sequence: next } => {
                    *sequence = next;
                    *pending = None;
                    *overlap = None;
                }
                NextMessage::Prepared { sequence: next, .. } if next != *sequence => {}
                NextMessage::Prepared { sequence, mut next } => {
                    if self.current_settings()?.transition.mode == TransitionMode::Smart {
                        next.waveform = Some(next.start_waveform(self));
                    }
                    self.updates
                        .send(Update::NextSourceRate(sequence, next.decoder.rate))
                        .map_err(|_| AudioError("Audio control closed".into()))?;
                    *pending = Some(*next);
                }
            }
        }
        Ok(())
    }

    fn finish_waveform(&self, playback: &mut Playback) {
        if let Some(peaks) = playback.waveform.finish() {
            let _ = self
                .updates
                .send(Update::Waveform(crate::analysis::WaveformUpdate {
                    instance_id: self.track.instance_id.clone(),
                    peaks,
                    partial: false,
                    features: playback.waveform.take_features(),
                }));
        }
    }

    fn emit_cached_loudness(&self, playback: &mut Playback, finished: bool) {
        let Some(ref cache_key) = self.track.loudness_key else {
            return;
        };
        if let Some((track_gain_db, track_peak)) =
            playback.pipeline.take_cacheable_loudness(finished)
        {
            let _ = self
                .updates
                .send(Update::Loudness(crate::model::LoudnessUpdate {
                    cache_key: cache_key.clone(),
                    track_gain_db,
                    track_peak,
                }));
        }
    }

    fn decode_next(
        &mut self,
        playback: &mut Playback,
        pending: &mut Option<PreparedNext>,
    ) -> Result<(), AudioError> {
        let source_rate = playback.decoder.rate;
        if let Some(raw) = playback.decoder.next()? {
            playback
                .waveform
                .record(playback.position, raw, source_rate);
            if let Some(peaks) = playback.waveform.take_progressive() {
                let _ = self
                    .updates
                    .send(Update::Waveform(crate::analysis::WaveformUpdate {
                        instance_id: self.track.instance_id.clone(),
                        peaks,
                        partial: true,
                        features: None,
                    }));
            }
            let result = self.process_packet(
                raw,
                source_rate,
                &mut playback.pipeline,
                &mut playback.outro,
                &mut playback.position,
                &playback.fully_buffered,
            );
            self.emit_cached_loudness(playback, false);
            return result;
        }
        let (tail, speed) = playback.pipeline.finish()?;
        self.emit_cached_loudness(playback, true);
        let buffered = playback.fully_buffered.load(Ordering::Acquire);
        if self.write(&tail, &mut playback.position, speed, buffered)?
            && self.generation == self.clock.generation.load(Ordering::Acquire)
        {
            let settings = self.current_settings()?;
            self.finish_waveform(playback);
            // "none" plays each track to its natural end; the renderer loads the next one.
            let prepared = match settings.transition.mode {
                TransitionMode::None => None,
                _ => pending.take(),
            };
            if let Some(prepared) = prepared {
                if !settings.transition_rate_mismatch(playback.decoder.rate, prepared.decoder.rate)
                {
                    return self.switch_gapless(playback, prepared);
                }
                eprintln!("Skipping native transition: next track sample rate differs");
            }
            self.finish(playback)
        } else {
            Ok(())
        }
    }

    fn write(
        &mut self,
        frames: &[[f32; 2]],
        position: &mut f64,
        speed: f64,
        fully_buffered: bool,
    ) -> Result<bool, AudioError> {
        if frames.is_empty() {
            return Ok(true);
        }
        let generation = self.generation;
        let cancel = self.cancel.clone();
        let clock = Arc::clone(&self.clock);
        let target = self.target.as_mut().expect("prepared audio output");
        let target_rate = target.rate;
        let inv_rate = speed / f64::from(target_rate);
        let pushed = target
            .producer_mut()
            .push_frames(frames, generation, position, inv_rate, &cancel, &clock);
        if pushed > 0 && generation == clock.generation.load(Ordering::Acquire) {
            let produced =
                clock.produced.fetch_add(pushed as u64, Ordering::Release) + pushed as u64;
            if !clock.started.load(Ordering::Acquire) {
                let consumed = clock.consumed.load(Ordering::Acquire);
                let buffered = produced.saturating_sub(consumed);
                if buffered >= start_watermark_frames(target_rate, fully_buffered) {
                    clock.started.store(true, Ordering::Release);
                }
            }
        }
        Ok(pushed == frames.len())
    }

    fn current_settings(&self) -> Result<Settings, AudioError> {
        self.settings
            .lock()
            .map(|settings| settings.clone())
            .map_err(|_| AudioError("Audio settings poisoned".into()))
    }

    fn target(&self) -> &Target {
        self.target.as_ref().expect("prepared audio output")
    }

    fn report_duration(&self, duration: f64) -> Result<(), AudioError> {
        self.updates
            .send(Update::Duration(self.generation, duration))
            .map_err(|_| AudioError("Audio control closed".into()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pcm_buffer::{pcm_channel, PcmSignal};

    #[test]
    fn start_watermark_waits_500ms_for_streaming_and_starts_immediately_when_fully_buffered() {
        assert_eq!(start_watermark_frames(48_000, false), 24_000);
        assert_eq!(start_watermark_frames(44_100, false), 22_050);
        assert_eq!(start_watermark_frames(192_000, false), 96_000);
        assert_eq!(start_watermark_frames(48_000, true), 1);
    }

    #[test]
    fn target_returns_exclusive_producer_ownership_on_drop() {
        let signal = Arc::new(PcmSignal::default());
        let (producer, _consumer) = pcm_channel(16, signal, 42);
        let (tx, rx) = std::sync::mpsc::channel();
        {
            let _target = Target::new(48_000, producer, tx);
        }
        let returned = rx.try_recv().expect("producer returned on drop");
        assert_eq!(returned.output_id(), 42);
    }
}
