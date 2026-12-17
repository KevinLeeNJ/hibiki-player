use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum MprisAction {
    Play,
    Pause,
    PlayPause,
    Stop,
    Next,
    Previous,
    Raise,
    Quit,
    Volume { volume: i32 },
    Shuffle { shuffle: bool },
    Repeat { repeat: String },
    Position { position: f64 },
    Seek { offset: f64 },
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MprisStateUpdate {
    pub position_sec: Option<f64>,
    pub seek_sec: Option<f64>,
    pub volume: Option<f64>,
    pub playback_status: Option<String>,
    pub repeat: Option<String>,
    pub shuffle: Option<bool>,
    pub lyrics: Option<String>,
    pub song: Option<Value>,
    pub image_url: Option<String>,
}

#[cfg(target_os = "linux")]
mod imp {
    use super::{MprisAction, MprisStateUpdate};
    use parking_lot::Mutex;
    use std::collections::HashMap;
    use std::sync::Arc;
    use zbus::zvariant::{ObjectPath, Value as ZValue};

    #[derive(Default)]
    struct InnerState {
        playback_status: String,
        loop_status: String,
        shuffle: bool,
        volume: f64,
        position_us: i64,
        metadata: HashMap<String, String>,
    }

    pub struct MprisService {
        state: Arc<Mutex<InnerState>>,
        _conn: Option<zbus::Connection>,
    }

    impl MprisService {
        pub async fn start(_on_action: Arc<dyn Fn(MprisAction) + Send + Sync>) -> Self {
            let state = Arc::new(Mutex::new(InnerState {
                playback_status: "Stopped".into(),
                loop_status: "None".into(),
                shuffle: false,
                volume: 1.0,
                position_us: 0,
                metadata: HashMap::new(),
            }));
            let conn = zbus::Connection::session().await.ok();
            if let Some(c) = &conn {
                let _ = c.request_name("org.mpris.MediaPlayer2.Hibiki").await;
            }
            let _ = (
                ObjectPath::try_from("/org/mpris/MediaPlayer2"),
                ZValue::from(0i64),
            );
            Self { state, _conn: conn }
        }

        pub fn update(&self, patch: MprisStateUpdate) {
            let mut st = self.state.lock();
            if let Some(pos) = patch.position_sec {
                st.position_us = (pos * 1_000_000.0) as i64;
            }
            if let Some(vol) = patch.volume {
                st.volume = (vol / 100.0).clamp(0.0, 1.0);
            }
            if let Some(status) = patch.playback_status {
                st.playback_status = status;
            }
            if let Some(rep) = patch.repeat {
                st.loop_status = rep;
            }
            if let Some(shuf) = patch.shuffle {
                st.shuffle = shuf;
            }
            if let Some(lyrics) = patch.lyrics {
                st.metadata.insert("xesam:asText".into(), lyrics);
            }
        }
    }
}

#[cfg(not(target_os = "linux"))]
mod imp {
    use super::{MprisAction, MprisStateUpdate};
    use std::sync::Arc;

    pub struct MprisService;

    impl MprisService {
        pub async fn start(_on_action: Arc<dyn Fn(MprisAction) + Send + Sync>) -> Self {
            Self
        }

        pub fn update(&self, _patch: MprisStateUpdate) {}
    }
}

pub use imp::MprisService;
