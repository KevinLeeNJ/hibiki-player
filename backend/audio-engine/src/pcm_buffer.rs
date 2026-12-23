use crate::output::Clock;
use ringbuf::{
    traits::{Consumer, Observer, Producer, Split},
    HeapCons, HeapProd, HeapRb,
};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Condvar, Mutex,
    },
    time::Duration,
};
use tokio_util::sync::CancellationToken;

pub const DECODED_BUFFER_MS: usize = 3_000;
const SEGMENT_RING_CAPACITY: usize = 2_048;
const WAIT_TIMEOUT: Duration = Duration::from_millis(20);
const STACK_CHUNK_FRAMES: usize = 256;

pub fn decoded_buffer_frames(rate: u32) -> usize {
    (rate as usize * DECODED_BUFFER_MS / 1000).max(1)
}

#[derive(Default)]
pub struct PcmSignal {
    waiting: AtomicBool,
    mutex: Mutex<()>,
    condvar: Condvar,
}

impl PcmSignal {
    /// Lock-free on the real-time audio thread: wakes a parked decode thread only when needed.
    pub fn notify(&self) {
        if self.waiting.swap(false, Ordering::AcqRel) {
            self.condvar.notify_one();
        }
    }

    fn wait_for_space(&self, has_space_or_abort: impl Fn() -> bool) {
        let Ok(guard) = self.mutex.lock() else {
            return;
        };
        self.waiting.store(true, Ordering::Release);
        if has_space_or_abort() {
            self.waiting.store(false, Ordering::Relaxed);
            return;
        }
        let _ = self.condvar.wait_timeout(guard, WAIT_TIMEOUT);
        self.waiting.store(false, Ordering::Relaxed);
    }
}

#[derive(Clone, Copy, Debug)]
struct PcmSegment {
    generation: u64,
    start_position: f64,
    position_step: f64,
    frames: usize,
}

pub struct PcmProducer {
    samples: HeapProd<f32>,
    segments: HeapProd<PcmSegment>,
    signal: Arc<PcmSignal>,
    output_id: u64,
}

pub struct PcmConsumer {
    samples: HeapCons<f32>,
    segments: HeapCons<PcmSegment>,
    current: Option<PcmSegment>,
    signal: Arc<PcmSignal>,
}

pub struct PopResult {
    pub frames: usize,
    pub last_position: Option<f64>,
    pub hit_future_generation: bool,
}

pub fn pcm_channel(
    frame_capacity: usize,
    signal: Arc<PcmSignal>,
    output_id: u64,
) -> (PcmProducer, PcmConsumer) {
    let capacity = frame_capacity.max(1);
    let (samples_prod, samples_cons) = HeapRb::<f32>::new(capacity * 2).split();
    let (segments_prod, segments_cons) = HeapRb::<PcmSegment>::new(SEGMENT_RING_CAPACITY).split();
    (
        PcmProducer {
            samples: samples_prod,
            segments: segments_prod,
            signal: Arc::clone(&signal),
            output_id,
        },
        PcmConsumer {
            samples: samples_cons,
            segments: segments_cons,
            current: None,
            signal,
        },
    )
}

impl PcmProducer {
    pub fn output_id(&self) -> u64 {
        self.output_id
    }

    pub fn try_push_segment(
        &mut self,
        frames: &[[f32; 2]],
        generation: u64,
        start_position: f64,
        position_step: f64,
    ) -> usize {
        if frames.is_empty() || self.segments.vacant_len() == 0 {
            return 0;
        }
        let available_frames = (self.samples.vacant_len() / 2).min(frames.len());
        if available_frames == 0 {
            return 0;
        }
        let mut pushed = 0usize;
        let mut interleaved = [0.0_f32; STACK_CHUNK_FRAMES * 2];
        while pushed < available_frames {
            let chunk_frames = (available_frames - pushed).min(STACK_CHUNK_FRAMES);
            for (i, frame) in frames[pushed..pushed + chunk_frames].iter().enumerate() {
                interleaved[i * 2] = frame[0];
                interleaved[i * 2 + 1] = frame[1];
            }
            let written_samples = self.samples.push_slice(&interleaved[..chunk_frames * 2]);
            let written_frames = written_samples / 2;
            pushed += written_frames;
            if written_frames < chunk_frames {
                break;
            }
        }
        if pushed > 0 {
            let segment = PcmSegment {
                generation,
                start_position,
                position_step,
                frames: pushed,
            };
            assert!(
                self.segments.try_push(segment).is_ok(),
                "SPSC segment ring unexpectedly full"
            );
        }
        pushed
    }

    // Pace DSP before it commits samples to the output ring. Startup must still be
    // free to reach its watermark, and a seek must never wait for the old queue.
    pub fn wait_for_dsp(
        &mut self,
        limit: usize,
        generation: u64,
        cancel: &CancellationToken,
        clock: &Clock,
    ) -> bool {
        let aborted =
            || cancel.is_cancelled() || generation != clock.generation.load(Ordering::Acquire);
        let ready = || {
            aborted()
                || !clock.started.load(Ordering::Acquire)
                || self.samples.occupied_len() / 2 < limit
        };
        while !ready() {
            self.signal.wait_for_space(ready);
        }
        !aborted()
    }

    pub fn push_frames(
        &mut self,
        frames: &[[f32; 2]],
        generation: u64,
        position: &mut f64,
        position_step: f64,
        cancel: &CancellationToken,
        clock: &Clock,
    ) -> usize {
        let mut offset = 0usize;
        while offset < frames.len() {
            if cancel.is_cancelled() || generation != clock.generation.load(Ordering::Acquire) {
                break;
            }
            let pushed =
                self.try_push_segment(&frames[offset..], generation, *position, position_step);
            if pushed > 0 {
                *position += position_step * pushed as f64;
                offset += pushed;
                continue;
            }
            let signal = Arc::clone(&self.signal);
            signal.wait_for_space(|| {
                cancel.is_cancelled()
                    || generation != clock.generation.load(Ordering::Acquire)
                    || (self.samples.vacant_len() >= 2 && self.segments.vacant_len() > 0)
            });
        }
        offset
    }
}

impl PcmConsumer {
    pub fn discard_stale(&mut self, generation: u64) -> usize {
        let mut discarded = 0usize;
        if let Some(seg) = self.current {
            if seg.generation < generation {
                self.samples.skip(seg.frames * 2);
                discarded += seg.frames;
                self.current = None;
            }
        }
        if self.current.is_none() {
            while let Some(seg) = self.segments.try_peek().copied() {
                if seg.generation >= generation {
                    break;
                }
                let _ = self.segments.try_pop();
                self.samples.skip(seg.frames * 2);
                discarded += seg.frames;
            }
        }
        discarded
    }

    pub fn pop_chunk(&mut self, generation: u64, out_interleaved: &mut [f32]) -> PopResult {
        let max_frames = out_interleaved.len() / 2;
        let mut frames_read = 0usize;
        let mut last_position = None;
        let mut hit_future_generation = false;

        while frames_read < max_frames {
            if self.current.is_none() {
                self.current = self.segments.try_pop();
            }
            let Some(mut seg) = self.current else {
                break;
            };
            if seg.generation < generation {
                self.samples.skip(seg.frames * 2);
                self.current = None;
                continue;
            }
            if seg.generation > generation {
                self.current = Some(seg);
                hit_future_generation = true;
                break;
            }
            let want = (max_frames - frames_read).min(seg.frames);
            let dst = &mut out_interleaved[frames_read * 2..(frames_read + want) * 2];
            let got = self.samples.pop_slice(dst) / 2;
            if got == 0 {
                self.current = Some(seg);
                break;
            }
            let end_position = seg.start_position + seg.position_step * got as f64;
            last_position = Some(end_position);
            frames_read += got;
            seg.start_position = end_position;
            seg.frames -= got;
            self.current = (seg.frames > 0).then_some(seg);
            if got < want {
                break;
            }
        }

        PopResult {
            frames: frames_read,
            last_position,
            hit_future_generation,
        }
    }

    pub fn notify_space(&self) {
        self.signal.notify();
    }

    #[cfg(test)]
    pub fn is_empty(&self) -> bool {
        self.current.is_none() && self.segments.is_empty() && self.samples.is_empty()
    }

    #[cfg(test)]
    pub fn occupied_frames(&self) -> usize {
        self.samples.occupied_len() / 2
    }

    #[cfg(test)]
    pub fn peek_generation(&mut self) -> Option<u64> {
        if self.current.is_none() {
            self.current = self.segments.try_pop();
        }
        self.current.map(|seg| seg.generation)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn buffer_capacity_spans_three_seconds() {
        assert_eq!(decoded_buffer_frames(44_100), 132_300);
        assert_eq!(decoded_buffer_frames(48_000), 144_000);
        assert_eq!(decoded_buffer_frames(192_000), 576_000);
    }

    #[test]
    fn batch_push_and_pop_preserve_samples_and_segment_positions() {
        let signal = Arc::new(PcmSignal::default());
        let (mut prod, mut cons) = pcm_channel(16, signal, 1);
        let clock = Clock::default();
        clock.begin(1, 0.0);
        let cancel = CancellationToken::new();

        let frames = [[0.1, -0.1], [0.2, -0.2], [0.3, -0.3], [0.4, -0.4]];
        let mut pos = 1.0;
        assert_eq!(
            prod.push_frames(&frames, 1, &mut pos, 0.25, &cancel, &clock),
            4
        );
        assert!((pos - 2.0).abs() < 1e-9);

        let mut out = [0.0_f32; 4];
        let first = cons.pop_chunk(1, &mut out);
        assert_eq!(first.frames, 2);
        assert!(!first.hit_future_generation);
        assert_eq!(out, [0.1, -0.1, 0.2, -0.2]);
        assert!((first.last_position.unwrap() - 1.5).abs() < 1e-9);

        let second = cons.pop_chunk(1, &mut out);
        assert_eq!(second.frames, 2);
        assert_eq!(out, [0.3, -0.3, 0.4, -0.4]);
        assert!((second.last_position.unwrap() - 2.0).abs() < 1e-9);
        assert!(cons.is_empty());
    }

    #[test]
    fn discard_stale_skips_old_generation_and_keeps_current() {
        let signal = Arc::new(PcmSignal::default());
        let (mut prod, mut cons) = pcm_channel(16, signal, 1);
        assert_eq!(prod.try_push_segment(&[[0.9, 0.9]; 4], 1, 0.0, 0.1), 4);
        assert_eq!(prod.try_push_segment(&[[0.25, -0.25]; 2], 2, 5.0, 0.1), 2);

        assert_eq!(cons.discard_stale(2), 4);
        assert_eq!(cons.occupied_frames(), 2);

        let mut out = [0.0_f32; 4];
        let res = cons.pop_chunk(2, &mut out);
        assert_eq!(res.frames, 2);
        assert_eq!(out, [0.25, -0.25, 0.25, -0.25]);
        assert!((res.last_position.unwrap() - 5.2).abs() < 1e-9);
    }

    #[test]
    fn dsp_wait_leaves_queued_audio_intact_and_unblocks_on_consumption_or_seek() {
        let clock = Clock::default();
        clock.begin(1, 0.0);
        let cancel = CancellationToken::new();
        let signal = &clock.producer_signal;
        let (mut prod, mut cons) = pcm_channel(64, signal.clone(), 1);
        assert_eq!(prod.try_push_segment(&[[0.3; 2]; 8], 1, 0.0, 0.01), 8);
        assert!(prod.wait_for_dsp(8, 1, &cancel, &clock)); // startup
        clock.started.store(true, Ordering::Release);
        std::thread::scope(|scope| {
            let blocked = scope.spawn(|| prod.wait_for_dsp(8, 1, &cancel, &clock));
            let start = Instant::now();
            while !signal.waiting.load(Ordering::Acquire) {
                if start.elapsed() > Duration::from_secs(2) {
                    cancel.cancel();
                    panic!("producer did not wait at DSP watermark");
                }
                std::thread::yield_now();
            }
            let mut output = [0.0; 2];
            assert_eq!(cons.pop_chunk(1, &mut output).frames, 1);
            assert_eq!(output, [0.3; 2]);
            cons.notify_space();
            assert!(blocked.join().unwrap());
        });
        assert_eq!(cons.occupied_frames(), 7);
        clock.begin(2, 1.0);
        assert!(!prod.wait_for_dsp(4, 1, &cancel, &clock));
        cancel.cancel();
        assert!(!prod.wait_for_dsp(4, 2, &cancel, &clock));
    }

    #[test]
    fn consumer_wakeup_unblocks_full_producer_promptly() {
        let signal = Arc::new(PcmSignal::default());
        let (mut prod, mut cons) = pcm_channel(4, Arc::clone(&signal), 1);
        let clock = Arc::new(Clock::default());
        clock.begin(1, 0.0);
        let cancel = CancellationToken::new();

        assert_eq!(prod.try_push_segment(&[[0.5, 0.5]; 4], 1, 0.0, 0.01), 4);
        let clock_bg = Arc::clone(&clock);
        let cancel_bg = cancel.clone();
        let handle = std::thread::spawn(move || {
            let start = Instant::now();
            let mut pos = 0.04;
            let pushed =
                prod.push_frames(&[[0.25, 0.25]; 2], 1, &mut pos, 0.01, &cancel_bg, &clock_bg);
            (pushed, start.elapsed())
        });

        std::thread::sleep(Duration::from_millis(5));
        let mut out = [0.0_f32; 8];
        assert_eq!(cons.pop_chunk(1, &mut out).frames, 4);
        cons.notify_space();

        let (pushed, elapsed) = handle.join().unwrap();
        assert_eq!(pushed, 2);
        assert!(elapsed < Duration::from_millis(100));
    }
}
