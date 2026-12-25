use super::*;
use crate::engine::tests::settings;
use crate::model::Track;

fn track(instance: &str) -> Track {
    Track {
        instance_id: instance.into(),
        url: "http://unused.invalid".into(),
        queue_revision: 3,
        duration: 120.0,
        gain_db: 0.0,
        analysis: None,
        transition_hints: None,
        waveform_preview: false,
        replay_gain: Default::default(),
        loudness_key: None,
    }
}

#[test]
fn suspend_preserves_track_pause_seek_and_latest_prefetch_without_opening_a_device() {
    let mut engine = Engine::new().unwrap();
    engine.store_settings(settings()).unwrap();
    engine.track = Some(track("current"));
    engine.prepared_track = Some(track("old-next"));
    engine.clock.begin(0, 24.5);
    engine.pause(false);
    engine.set_suspended(true).unwrap();

    let held = engine.snapshot();
    assert_eq!(held.instance_id.as_deref(), Some("current"));
    assert_eq!(held.queue_revision, 3);
    assert_eq!(held.position, 24.5);
    assert!(!held.paused);
    assert!(held.buffering);
    assert!(held.error.is_none());

    engine.seek(50.0).unwrap();
    engine.pause(true);
    engine.prepare_next(Some(track("new-next"))).unwrap();
    engine.configure(settings()).unwrap();
    assert_eq!(engine.snapshot().position, 50.0);
    assert!(engine.snapshot().paused);
    assert_eq!(
        engine.prepared_track.as_ref().unwrap().instance_id,
        "new-next"
    );
    assert!(engine.output.is_none());

    engine.set_suspended(false).unwrap();
    assert!(matches!(engine.recovery, Some(Recovery::Waiting { .. })));
    engine.stop();
    assert!(engine.recovery.is_none());
}

#[test]
fn failed_reopens_are_throttled_and_report_a_terminal_output_error() {
    let mut engine = Engine::new().unwrap();
    let now = Instant::now();
    engine.recovery = Some(Recovery::waiting(now));
    engine.pause(false);
    engine.retry_recovery(now, |_| Err(AudioError("device removed".into())));
    engine.retry_recovery(now + Duration::from_millis(1), |_| {
        panic!("must wait for retry interval")
    });
    assert!(engine.error.is_none());
    engine.retry_recovery(now + RETRY_WINDOW, |_| {
        Err(AudioError("device removed".into()))
    });
    assert!(engine.recovery.is_none());
    assert!(engine.error.as_deref().unwrap().contains("Audio output"));
    assert!(engine.clock.paused.load(Ordering::Acquire));
}

#[test]
fn loading_during_suspend_replaces_play_intent_without_opening_audio() {
    let mut engine = Engine::new().unwrap();
    engine.store_settings(settings()).unwrap();
    engine.track = Some(track("previous"));
    engine.prepared_track = Some(track("old-next"));
    engine.set_suspended(true).unwrap();

    engine
        .load(track("selected"), 13.0, false, settings())
        .unwrap();
    let snapshot = engine.snapshot();
    assert_eq!(snapshot.instance_id.as_deref(), Some("selected"));
    assert_eq!(snapshot.position, 13.0);
    assert!(!snapshot.paused);
    assert!(snapshot.buffering);
    assert!(engine.prepared_track.is_none());
    assert!(engine.output.is_none());
}

#[test]
fn route_change_after_track_end_clears_idle_output_binding() {
    let mut engine = Engine::new().unwrap();
    engine.store_settings(settings()).unwrap();
    engine.track = Some(track("finished"));
    engine.complete = true;
    engine.clock.produced.store(100, Ordering::Release);
    engine.clock.consumed.store(100, Ordering::Release);
    engine.clock.route_changed.store(true, Ordering::Release);
    assert!(!engine.has_unfinished_track());
    engine.recover_if_needed();
    assert!(!engine.clock.route_changed.load(Ordering::Acquire));
    assert!(engine.output.is_none());
    assert!(engine.producer.is_none());
}
