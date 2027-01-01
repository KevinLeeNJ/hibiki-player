use super::WaveformCollector;
use crate::{
    analysis::{AnalysisMode, Analyzer, WaveformUpdate},
    decoder::DecoderStream,
    model::{AudioError, Track},
    worker::{Job, Update},
};
use std::{
    fs::File,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};
use symphonia::core::{io::MediaSource, probe::Hint};
use tokio_util::sync::CancellationToken;

struct Scan {
    peaks: Vec<u8>,
    features: Option<Box<crate::analysis::AudioFeatures>>,
}

static SCAN_SLOT: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);

pub(crate) enum PreviewSource {
    Local(PathBuf, Hint),
    Buffered(Box<dyn MediaSource>, Hint),
}

impl PreviewSource {
    fn open(self) -> Result<DecoderStream, AudioError> {
        match self {
            Self::Local(path, hint) => {
                let file = File::open(path).map_err(|e| AudioError(e.to_string()))?;
                DecoderStream::open_with_hint(Box::new(file), 0.0, &hint)
            }
            Self::Buffered(reader, hint) => DecoderStream::open_with_hint(reader, 0.0, &hint),
        }
    }

    fn scan(
        self,
        duration: f64,
        cancel: &CancellationToken,
        done: &AtomicBool,
        mode: Option<AnalysisMode>,
    ) -> Result<Option<Scan>, AudioError> {
        if cancel.is_cancelled() || done.load(Ordering::Relaxed) {
            return Ok(None);
        }
        let mut decoder = self.open()?;
        let rate = decoder.rate;
        let duration = if decoder.duration > 0.0 {
            decoder.duration
        } else {
            duration
        };
        if !duration.is_finite() || duration <= 0.0 {
            return Ok(None);
        }
        let mut peaks = WaveformCollector::new(0.0, duration);
        peaks.analyzer =
            mode.and_then(|m| Analyzer::new(rate, duration, m == AnalysisMode::Lyrics));
        let mut frames = 0u64;
        while !cancel.is_cancelled() && !done.load(Ordering::Relaxed) {
            let Some(packet) = decoder.next()? else {
                // A truncated download can also look like EOF. Never promote
                // a substantially incomplete envelope to the persistent cache.
                let actual = frames as f64 / f64::from(rate);
                if (duration - actual).abs() > (duration * 0.01).max(0.1) {
                    return Ok(None);
                }
                return Ok(peaks.finish().map(|data| Scan {
                    peaks: data,
                    features: peaks.take_features(),
                }));
            };
            peaks.record(frames as f64 / f64::from(rate), packet, rate);
            frames += packet.len() as u64;
        }
        Ok(None)
    }
}

impl WaveformCollector {
    pub(crate) fn with_preview(
        mut self,
        job: &Job,
        track: &Track,
        source: Option<PreviewSource>,
        rate: u32,
    ) -> Self {
        let mode = track.analysis;
        if let Some(hints) = track.transition_hints {
            let _ = self.hints.set(hints);
        }
        let Some(source) = source else {
            if self.complete {
                self.analyzer = mode
                    .and_then(|m| Analyzer::new(rate, self.duration, m == AnalysisMode::Lyrics));
            }
            return self;
        };
        self.schedule(job, track, source);
        self
    }

    fn schedule(&mut self, job: &Job, track: &Track, source: PreviewSource) {
        let mode = track.analysis;
        let done = Arc::new(AtomicBool::new(false));
        self.preview_done = Some(done.clone());
        let cancel = job.cancel.clone();
        let updates = job.updates.clone();
        let instance = track.instance_id.clone();
        let duration = self.duration;
        let hints = self.hints.clone();
        let delay = if track.instance_id == job.track.instance_id {
            60
        } else {
            400
        };
        job.runtime.spawn(async move {
            // Coalesce rapid skips before opening a second decoder. Never run
            // analysis in the audio callback, DSP worker or async IO threads.
            let Ok(permit) = (tokio::select! {
                _ = cancel.cancelled() => return,
                permit = async {
                    tokio::time::sleep(Duration::from_millis(delay)).await;
                    SCAN_SLOT.acquire().await
                } => permit,
            }) else {
                return;
            };
            if cancel.is_cancelled() || done.load(Ordering::Relaxed) {
                return;
            }
            tokio::task::spawn_blocking(move || {
                let _permit = permit;
                match source.scan(duration, &cancel, &done, mode) {
                    Ok(Some(Scan { peaks, features }))
                        if !cancel.is_cancelled() && !done.swap(true, Ordering::AcqRel) =>
                    {
                        if let Some(ref data) = features {
                            let _ = hints.set(data.hints);
                        }
                        let _ = updates.send(Update::Waveform(WaveformUpdate {
                            instance_id: instance,
                            peaks,
                            partial: false,
                            features,
                        }));
                    }
                    Err(_) | Ok(_) => {} // Live collection remains active on unsupported sources.
                }
            });
        });
    }
}

impl Drop for WaveformCollector {
    fn drop(&mut self) {
        if let Some(done) = &self.preview_done {
            done.store(true, Ordering::Release);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn waveform_preview_decodes_both_ends_without_waiting_for_playback() {
        let wav = crate::tests::wav(8_000 * 8, 8_000);
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preview.wav");
        std::fs::write(&path, &wav).unwrap();
        let cancel = CancellationToken::new();
        let done = AtomicBool::new(false);
        let scan = |source: PreviewSource| {
            source
                .scan(0.0, &cancel, &done, Some(AnalysisMode::Lyrics))
                .unwrap()
        };
        let scan_result = scan(PreviewSource::Local(path.clone(), Hint::new())).unwrap();
        assert_eq!(scan_result.features.unwrap().onsets.len(), 200);
        let peaks = scan_result.peaks;
        assert_eq!(peaks.len(), 256);
        assert!(peaks.iter().all(|&v| v > 240));
        let partial = Cursor::new(wav[..wav.len() / 2].to_vec());
        assert!(scan(PreviewSource::Buffered(Box::new(partial), Hint::new())).is_none());
        cancel.cancel();
        assert!(scan(PreviewSource::Local(path, Hint::new())).is_none());
    }

    #[test]
    fn waveform_preview_stops_live_collection_after_success() {
        let mut collector = WaveformCollector::new(0.0, 1.0);
        collector.preview_done = Some(Arc::new(AtomicBool::new(true)));
        collector.record(0.0, &[[0.9; 2]; 64], 64);
        assert!(collector.take_progressive().is_none());
        assert!(collector.finish().is_none());
    }

    #[test]
    #[ignore = "provide WAVEFORM_TEST_FILE for a local decoder benchmark"]
    fn waveform_preview_benchmark() {
        let path = PathBuf::from(std::env::var_os("WAVEFORM_TEST_FILE").unwrap());
        let mut hint = Hint::new();
        hint.with_extension(path.extension().unwrap().to_str().unwrap());
        let start = std::time::Instant::now();
        let peaks = PreviewSource::Local(path, hint)
            .scan(
                0.0,
                &CancellationToken::new(),
                &AtomicBool::new(false),
                Some(AnalysisMode::Lyrics),
            )
            .unwrap()
            .unwrap()
            .peaks;
        eprintln!(
            "Waveform {:?}, {} nonzero bins",
            start.elapsed(),
            peaks.iter().filter(|v| **v != 0).count()
        );
        assert_eq!(peaks.len(), 256);
    }
}
