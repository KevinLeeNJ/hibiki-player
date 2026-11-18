use serde::{Deserialize, Serialize};

#[cfg(target_os = "windows")]
mod windows;

#[cfg(target_os = "windows")]
pub fn register_process_identity() {
    if let Err(error) = windows::set_process_app_id() {
        eprintln!("Could not set Windows media app identity: {error}");
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct State {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    #[cfg_attr(not(target_os = "windows"), allow(dead_code))]
    pub artwork: Option<String>,
    pub duration: f64,
    pub position: f64,
    #[cfg_attr(not(target_os = "windows"), allow(dead_code))]
    pub status: Status,
}

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    Playing,
    Paused,
    Stopped,
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
#[derive(Serialize)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum Action {
    Play,
    Pause,
    Next,
    Previous,
    Stop,
    Seek { position: f64 },
}

impl State {
    pub fn is_valid(&self) -> bool {
        const MAX_DURATION: f64 = 7.0 * 86400.0;
        !self.id.is_empty()
            && self
                .artwork
                .as_ref()
                .is_none_or(|data| data.len() <= 65_536)
            && [&self.id, &self.title, &self.artist, &self.album]
                .iter()
                .all(|text| text.len() <= 4096)
            && (0.0..=MAX_DURATION).contains(&self.duration)
            && (0.0..=MAX_DURATION).contains(&self.position)
    }
}

#[derive(Default)]
pub struct MediaSession {
    #[cfg(target_os = "windows")]
    controller: Option<windows::SessionThread>,
}

impl MediaSession {
    pub fn sync(
        &mut self,
        state: Option<State>,
    ) -> Result<Vec<Action>, Box<dyn std::error::Error>> {
        #[cfg(target_os = "windows")]
        {
            let Some(state) = state else {
                self.controller = None;
                return Ok(vec![]);
            };
            let result = self.update(state);
            if result.is_err() {
                self.controller = None;
            }
            result
        }
        #[cfg(not(target_os = "windows"))]
        if state.is_some() {
            Err("Native Windows media controls unavailable".into())
        } else {
            Ok(vec![])
        }
    }

    #[cfg(target_os = "windows")]
    fn update(&mut self, state: State) -> Result<Vec<Action>, Box<dyn std::error::Error>> {
        if self.controller.is_none() {
            self.controller = Some(windows::SessionThread::start()?);
        }
        Ok(self
            .controller
            .as_mut()
            .expect("initialized controller")
            .update(state)?)
    }
}
