include!(concat!(env!("OUT_DIR"), "/audio.rs"));

use music_audio_engine::model::{Settings, Track};
use music_local_store::Store;
use parking_lot::Mutex;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Load {
    track: Track,
    start: f64,
    paused: bool,
    settings: Settings,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Seek {
    position: f64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Pause {
    paused: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PrepareNext {
    track: Option<Track>,
}

fn hydrate_cached_loudness(track: &mut Track, store: &Arc<Mutex<Option<Store>>>) {
    if track.replay_gain.has_gain() {
        return;
    }
    let Some(ref key) = track.loudness_key else {
        return;
    };
    // An optional cache hit must never queue playback behind streaming metadata writes.
    let Some(guard) = store.try_lock() else {
        return;
    };
    let Some(store) = guard.as_ref() else { return };
    match store.track_loudness(key) {
        Ok(Some(cached)) if cached.track_gain_db <= 0.0 => {
            track.replay_gain.track_gain = Some(cached.track_gain_db);
            track.replay_gain.track_peak = Some(cached.track_peak);
        }
        // Old provisional entries may reflect only a quiet intro. Measure them again.
        Ok(_) => {}
        Err(error) => eprintln!("Loudness cache read failed: {error}"),
    }
}

pub fn execute_audio_command(
    engine_slot: &mut Option<music_audio_engine::Engine>,
    force_audio_push: &mut bool,
    store: &Arc<Mutex<Option<Store>>>,
    method: &str,
    params: Option<&Value>,
) -> Result<Value, Box<dyn std::error::Error>> {
    if engine_slot.is_none() {
        *engine_slot = Some(music_audio_engine::Engine::new()?);
    }
    let engine = engine_slot.as_mut().expect("engine");
    let params = params.cloned().unwrap_or(Value::Null);
    match method {
        "load" => {
            let mut request: Load = serde_json::from_value(params)?;
            hydrate_cached_loudness(&mut request.track, store);
            engine.load(
                request.track,
                request.start,
                request.paused,
                request.settings,
            )?;
            *force_audio_push = true;
        }
        "configure" => {
            engine.configure(serde_json::from_value(params)?)?;
            *force_audio_push = true;
        }
        "seek" => {
            let request: Seek = serde_json::from_value(params)?;
            engine.seek(request.position)?;
            *force_audio_push = true;
        }
        "setPaused" => {
            let request: Pause = serde_json::from_value(params)?;
            engine.pause(request.paused);
            *force_audio_push = true;
        }
        "stop" => {
            engine.stop();
            *force_audio_push = true;
        }
        "prepareNext" => {
            let mut request: PrepareNext = serde_json::from_value(params)?;
            if let Some(ref mut track) = request.track {
                hydrate_cached_loudness(track, store);
            }
            engine.prepare_next(request.track)?;
        }
        "visualizerSamples" => {
            return Ok(json!({ "method": method, "samples": engine.visualizer_samples()? }));
        }
        "snapshot" => return Ok(json!({ "method": method, "snapshot": engine.snapshot() })),
        _ => unreachable!("validated audio method"),
    }
    Ok(json!({ "method": method }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::Services;
    use music_audio_engine::model::LoudnessUpdate;

    fn track() -> Track {
        serde_json::from_value(json!({
            "url": "https://example.invalid/track",
            "queueRevision": 1, "duration": 30.0, "gainDb": 0.0,
            "instanceId": "instance", "loudnessKey": "online:wy:123"
        }))
        .unwrap()
    }

    #[test]
    fn loudness_cache_does_not_apply_an_old_intro_boost_or_override_tags() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Store::open(&dir.path().join("cache.sqlite")).unwrap();
        db.put_track_loudness("online:wy:123", 19.0, 0.01, 1)
            .unwrap();
        let shared = Arc::new(Mutex::new(Some(db)));
        let mut song = track();
        hydrate_cached_loudness(&mut song, &shared);
        assert!(!song.replay_gain.has_gain());
        shared
            .lock()
            .as_mut()
            .unwrap()
            .put_track_loudness("online:wy:123", -8.0, 0.95, 2)
            .unwrap();
        hydrate_cached_loudness(&mut song, &shared);
        assert_eq!(song.replay_gain.track_gain, Some(-8.0));
        song.replay_gain.track_gain = Some(2.0);
        hydrate_cached_loudness(&mut song, &shared);
        assert_eq!(song.replay_gain.track_gain, Some(2.0));
    }

    fn check_transport(store: &Arc<Mutex<Option<Store>>>) {
        let mut engine = Some(music_audio_engine::Engine::new().unwrap());
        for paused in [true, false] {
            let mut push = false;
            execute_audio_command(
                &mut engine,
                &mut push,
                store,
                "setPaused",
                Some(&json!({ "paused": paused })),
            )
            .unwrap();
            assert!(push);
            assert_eq!(engine.as_mut().unwrap().snapshot().paused, paused);
        }
    }

    #[test]
    fn loudness_cache_contention_does_not_block_pause_or_resume() {
        let dir = tempfile::tempdir().unwrap();
        let db = Store::open(&dir.path().join("cache.sqlite")).unwrap();
        let shared = Arc::new(Mutex::new(Some(db)));
        let services = Services::new(shared.clone(), Arc::new(|_| {}));
        let mut song = track();
        let (tx, rx) = std::sync::mpsc::channel();
        let guard = shared.lock();
        let worker_store = shared.clone();
        let worker = std::thread::spawn(move || {
            for gain in [-5.0, -8.0] {
                services.cache_loudness(vec![LoudnessUpdate {
                    cache_key: "online:wy:123".into(),
                    track_gain_db: gain,
                    track_peak: 0.95,
                }]);
            }
            hydrate_cached_loudness(&mut song, &worker_store);
            assert!(!song.replay_gain.has_gain());
            check_transport(&worker_store);
            tx.send(services).unwrap();
        });
        let result = rx.recv_timeout(std::time::Duration::from_secs(2));
        drop(guard);
        let _services = result.expect("transport blocked on database");
        worker.join().unwrap();
        for _ in 0..200 {
            let mut cached = track();
            hydrate_cached_loudness(&mut cached, &shared);
            if cached.replay_gain.track_gain == Some(-8.0) {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        panic!("final measurement did not supersede the provisional one");
    }
}
