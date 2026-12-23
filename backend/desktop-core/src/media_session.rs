use serde::{Deserialize, Serialize};
use std::sync::mpsc;

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "windows")]
mod windows;

#[cfg(target_os = "macos")]
pub use macos::{attach_main_loop, run_with_main_loop, shutdown_main_thread};

#[cfg(target_os = "windows")]
pub fn register_process_identity() {
    if let Err(error) = windows::set_process_app_id() {
        eprintln!("Could not set Windows media app identity: {error}");
    }
}

fn default_rate() -> f64 {
    1.0
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct State {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    #[cfg_attr(not(any(target_os = "windows", target_os = "macos")), allow(dead_code))]
    pub artwork: Option<String>,
    pub duration: f64,
    pub position: f64,
    #[serde(default = "default_rate")]
    #[cfg_attr(not(any(target_os = "windows", target_os = "macos")), allow(dead_code))]
    pub rate: f64,
    #[cfg_attr(not(any(target_os = "windows", target_os = "macos")), allow(dead_code))]
    pub status: Status,
}

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    Playing,
    Paused,
    Stopped,
}

#[cfg_attr(not(any(target_os = "windows", target_os = "macos")), allow(dead_code))]
#[derive(Clone, Debug, Serialize)]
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
        !self.id.is_empty()
            && self
                .artwork
                .as_ref()
                .is_none_or(|data| data.len() <= 65_536)
            && [&self.id, &self.title, &self.artist, &self.album]
                .iter()
                .all(|text| text.len() <= 4096)
            && self.duration.is_finite()
            && self.duration >= 0.0
            && self.position.is_finite()
            && self.position >= 0.0
            && self.rate.is_finite()
            && (0.25..=4.0).contains(&self.rate)
    }
}

#[derive(Default)]
pub struct MediaSession {
    #[cfg_attr(not(any(target_os = "windows", target_os = "macos")), allow(dead_code))]
    action_sender: Option<mpsc::Sender<Action>>,
    #[cfg(target_os = "macos")]
    controller: Option<macos::Session>,
    #[cfg(target_os = "windows")]
    controller: Option<windows::SessionThread>,
}

impl MediaSession {
    pub fn with_action_sender(sender: mpsc::Sender<Action>) -> Self {
        Self {
            action_sender: Some(sender),
            #[cfg(any(target_os = "windows", target_os = "macos"))]
            controller: None,
        }
    }
    pub fn sync(
        &mut self,
        state: Option<State>,
    ) -> Result<Vec<Action>, Box<dyn std::error::Error>> {
        #[cfg(any(target_os = "windows", target_os = "macos"))]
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
        #[cfg(not(any(target_os = "windows", target_os = "macos")))]
        if state.is_some() {
            Err("Native media controls unavailable".into())
        } else {
            Ok(vec![])
        }
    }

    #[cfg(target_os = "macos")]
    fn update(&mut self, state: State) -> Result<Vec<Action>, Box<dyn std::error::Error>> {
        if self.controller.is_none() {
            self.controller = Some(macos::Session::start(self.action_sender.clone())?);
        }
        Ok(self
            .controller
            .as_mut()
            .expect("initialized controller")
            .update(state, self.action_sender.clone())?)
    }

    #[cfg(target_os = "windows")]
    fn update(&mut self, state: State) -> Result<Vec<Action>, Box<dyn std::error::Error>> {
        if self.controller.is_none() {
            self.controller = Some(windows::SessionThread::start(self.action_sender.clone())?);
        }
        Ok(self
            .controller
            .as_mut()
            .expect("initialized controller")
            .update(state)?)
    }
}
