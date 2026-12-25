use super::*;
use crate::model::{Compressor, Equalizer, Transition};

pub(super) fn settings() -> Settings {
    Settings {
        volume: 0.0,
        muted: true,
        speed: 1.0,
        preserve_pitch: true,
        sample_rate: None,
        exclusive: true,
        device_id: None,
        fade_on_pause: false,
        equalizer: Equalizer {
            enabled: false,
            preamp: 0.0,
            bands: vec![],
        },
        compressor: Compressor {
            enabled: false,
            threshold: -20.0,
            ratio: 1.0,
            attack: 10.0,
            release: 100.0,
            makeup: 0.0,
            knee: 0.0,
        },
        transition: Transition::default(),
        replay_gain: Default::default(),
    }
}

#[test]
fn exclusive_auto_transition_status_uses_source_rate_and_ignores_stale_prefetch() {
    let mut engine = Engine::new().unwrap();
    engine.configure(settings()).unwrap();
    assert!(engine.output.is_none());

    let (sender, receiver) = mpsc::channel();
    engine.updates = Some(receiver);
    engine.source_rate = Some(44_100);
    engine.prefetch_sequence = 2;
    sender.send(Update::NextSourceRate(2, 44_100)).unwrap();
    sender.send(Update::NextSourceRate(1, 96_000)).unwrap();
    assert!(!engine.snapshot().transition_rate_mismatch);

    sender.send(Update::NextSourceRate(2, 96_000)).unwrap();
    assert!(engine.snapshot().transition_rate_mismatch);
    let fixed_rate = Settings {
        sample_rate: Some(48_000),
        ..settings()
    };
    assert!(!fixed_rate.transition_rate_mismatch(44_100, 96_000));
    let shared = Settings {
        exclusive: false,
        ..settings()
    };
    assert!(!shared.transition_rate_mismatch(44_100, 96_000));
}

#[test]
fn idle_engine_starts_paused_silent_and_tracks_playback_end() {
    let mut engine = Engine::new().unwrap();
    assert!(engine.clock.paused.load(Ordering::Acquire));
    assert!(engine.clock.paused_silent.load(Ordering::Acquire));
    assert!(!engine.needs_poll());
    assert!(!engine.is_playback_ended());

    engine.track = Some(crate::model::Track {
        instance_id: "track-1".into(),
        url: "http://unused.invalid".into(),
        queue_revision: 1,
        duration: 10.0,
        gain_db: 0.0,
        analysis: None,
        transition_hints: None,
        waveform_preview: false,
        replay_gain: Default::default(),
        loudness_key: None,
    });
    engine.complete = true;
    engine.clock.produced.store(64, Ordering::Release);
    engine.clock.consumed.store(32, Ordering::Release);
    assert!(!engine.is_playback_ended());

    engine.clock.consumed.store(64, Ordering::Release);
    assert!(engine.is_playback_ended());

    engine.pause(false);
    assert!(!engine.clock.paused_silent.load(Ordering::Acquire));
    engine.stop();
    assert!(engine.clock.paused.load(Ordering::Acquire));
    assert!(engine.clock.paused_silent.load(Ordering::Acquire));
    assert!(engine.pause_idle_since.is_none());
}

#[cfg(target_os = "macos")]
#[test]
fn macos_output_starts_lazily_and_suspends_after_pause_or_end_grace() {
    if crate::platform::list_output_devices().is_ok_and(|d| d.is_empty()) {
        return;
    }
    let mut shared_muted = Settings {
        exclusive: false,
        ..settings()
    };
    shared_muted.fade_on_pause = false;

    let mut engine = Engine::new().unwrap();
    engine.store_settings(shared_muted.clone()).unwrap();
    engine.replace_output(&shared_muted, None).unwrap();
    assert!(!engine.output.as_ref().unwrap().is_running());
    assert!(!engine.needs_poll());

    engine.track = Some(crate::model::Track {
        instance_id: "track-1".into(),
        url: "http://unused.invalid".into(),
        queue_revision: 1,
        duration: 10.0,
        gain_db: 0.0,
        analysis: None,
        transition_hints: None,
        waveform_preview: false,
        replay_gain: Default::default(),
        loudness_key: None,
    });
    engine.clock.begin(1, 0.0);
    engine.pause(false);
    assert!(engine.output.as_ref().unwrap().is_running());
    assert!(!engine.needs_poll());

    // Simulate pause with active fade-out (paused_silent still false): must not suspend yet.
    let t0 = std::time::Instant::now();
    engine.pause(true);
    engine.clock.paused_silent.store(false, Ordering::Release);
    assert!(engine.needs_poll());
    engine.sync_stream_state(t0);
    engine.sync_stream_state(t0 + std::time::Duration::from_secs(1));
    assert!(engine.output.as_ref().unwrap().is_running());

    // Once silent, grace window starts; resuming during grace cancels suspension.
    engine.clock.paused_silent.store(true, Ordering::Release);
    engine.sync_stream_state(t0 + std::time::Duration::from_secs(1));
    engine.sync_stream_state(t0 + std::time::Duration::from_millis(1050));
    assert!(engine.output.as_ref().unwrap().is_running());
    engine.pause(false);
    assert!(engine.pause_idle_since.is_none());
    assert!(engine.output.as_ref().unwrap().is_running());

    // Re-pause and wait past grace -> CoreAudio stream suspends and polling stops.
    engine.pause(true);
    engine.clock.paused_silent.store(true, Ordering::Release);
    let t1 = t0 + std::time::Duration::from_secs(2);
    engine.sync_stream_state(t1);
    engine.sync_stream_state(t1 + std::time::Duration::from_millis(150));
    assert!(!engine.output.as_ref().unwrap().is_running());
    assert!(!engine.needs_poll());

    // Seeking while running/paused resumes only when unpaused, and track end suspends after grace.
    engine.pause(false);
    assert!(engine.output.as_ref().unwrap().is_running());
    engine.complete = true;
    engine.clock.produced.store(100, Ordering::Release);
    engine.clock.consumed.store(100, Ordering::Release);
    assert!(engine.needs_poll());
    let t2 = t1 + std::time::Duration::from_secs(1);
    engine.sync_stream_state(t2);
    engine.sync_stream_state(t2 + std::time::Duration::from_millis(150));
    assert!(!engine.output.as_ref().unwrap().is_running());
    assert!(!engine.needs_poll());
}

#[test]
fn live_speed_change_accounts_for_delayed_frames_at_the_original_speed() {
    use crate::processing::Pipeline;

    for preserve_pitch in [true, false] {
        let mut config = settings();
        config.preserve_pitch = preserve_pitch;
        config.speed = 0.5;
        let mut pipeline =
            Pipeline::new(48_000, 48_000, config.clone(), 0.0, Default::default()).unwrap();
        let first = pipeline
            .process(&vec![[0.1; 2]; 4101], false, &config)
            .unwrap();
        config.speed = 2.0;
        assert!(pipeline.timing_changed(&config));
        let (tail, speed) = pipeline.finish().unwrap();
        assert!(!tail.is_empty());
        assert_eq!(speed, 0.5);
        assert_eq!(first.len() + tail.len(), 8202);

        let second = pipeline
            .process(&vec![[0.2; 2]; 4800], false, &config)
            .unwrap();
        assert!(!pipeline.timing_changed(&config));
        let (tail, speed) = pipeline.finish().unwrap();
        assert_eq!(speed, 2.0);
        assert_eq!(second.len() + tail.len(), 2400);
    }
}

#[test]
fn waveform_preview_keeps_paused_polling_bounded_until_complete() {
    let mut engine = Engine::new().unwrap();
    let (tx, rx) = mpsc::channel();
    engine.updates = Some(rx);
    engine.track = Some(crate::model::Track {
        instance_id: "song".into(),
        url: "file:///a.mp3".into(),
        queue_revision: 1,
        gain_db: 0.0,
        duration: 60.0,
        analysis: None,
        transition_hints: None,
        waveform_preview: true,
        replay_gain: Default::default(),
        loudness_key: None,
    });
    engine.preview_poll_until = Some(std::time::Instant::now() + std::time::Duration::from_secs(3));
    tx.send(Update::Waveform(crate::analysis::WaveformUpdate {
        instance_id: "song".into(),
        peaks: vec![1; 256],
        partial: true,
        features: None,
    }))
    .unwrap();
    engine.snapshot();
    assert!(engine.needs_poll());
    tx.send(Update::Waveform(crate::analysis::WaveformUpdate {
        instance_id: "song".into(),
        peaks: vec![2; 256],
        partial: false,
        features: None,
    }))
    .unwrap();
    engine.snapshot();
    assert!(!engine.needs_poll());
    engine.preview_poll_until = Some(std::time::Instant::now());
    assert!(!engine.needs_poll());
}
