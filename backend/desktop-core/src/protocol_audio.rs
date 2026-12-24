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
    let guard = store.lock();
    if let Some(cached) = guard
        .as_ref()
        .and_then(|s| s.track_loudness(key).ok().flatten())
    {
        track.replay_gain.track_gain = Some(cached.track_gain_db);
        track.replay_gain.track_peak = Some(cached.track_peak);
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
