include!(concat!(env!("OUT_DIR"), "/audio.rs"));

use music_audio_engine::model::{Settings, Track};
use serde::Deserialize;
use serde_json::{json, Value};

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

pub fn execute_audio_command(
    engine_slot: &mut Option<music_audio_engine::Engine>,
    force_audio_push: &mut bool,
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
            let request: Load = serde_json::from_value(params)?;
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
            let request: PrepareNext = serde_json::from_value(params)?;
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
