mod artwork;
mod session_thread;
pub(super) use session_thread::SessionThread;

use super::{Action, State, Status};
use std::sync::mpsc::{self, Receiver, Sender};
use windows::{
    core::{w, Result, HSTRING},
    Foundation::{TimeSpan, TypedEventHandler},
    Media::{
        MediaPlaybackStatus, MediaPlaybackType, Playback::MediaPlayer,
        PlaybackPositionChangeRequestedEventArgs, SystemMediaTransportControls,
        SystemMediaTransportControlsButton, SystemMediaTransportControlsButtonPressedEventArgs,
        SystemMediaTransportControlsTimelineProperties,
    },
    Win32::{
        System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
        UI::Shell::SetCurrentProcessExplicitAppUserModelID,
    },
};

pub(crate) fn set_process_app_id() -> Result<()> {
    unsafe { SetCurrentProcessExplicitAppUserModelID(w!("org.hibiki.player")) }
}

const TICKS_PER_SECOND: f64 = 10_000_000.0;

pub(super) struct Controller {
    controls: SystemMediaTransportControls,
    button: i64,
    seek: i64,
    actions: Receiver<Action>,
    current: Option<State>,
    _player: MediaPlayer,
    _apartment: Apartment,
}

struct Apartment;
impl Apartment {
    fn new() -> Result<Self> {
        unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
        Ok(Self)
    }
}
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { RoUninitialize() };
    }
}

impl Controller {
    pub fn new(push_sender: Option<Sender<Action>>) -> Result<Self> {
        let apartment = Apartment::new()?;
        // This MediaPlayer owns the Windows session only. Audio stays in the Rust engine.
        let player = MediaPlayer::new()?;
        player.CommandManager()?.SetIsEnabled(false)?;
        let controls = player.SystemMediaTransportControls()?;
        controls.SetIsPlayEnabled(true)?;
        controls.SetIsPauseEnabled(true)?;
        controls.SetIsNextEnabled(true)?;
        controls.SetIsPreviousEnabled(true)?;
        controls.SetIsStopEnabled(true)?;
        let (sender, actions) = mpsc::sync_channel(16);
        let from_buttons = sender.clone();
        let push_buttons = push_sender.clone();
        let button = controls.ButtonPressed(&TypedEventHandler::<
            SystemMediaTransportControls,
            SystemMediaTransportControlsButtonPressedEventArgs,
        >::new(move |_, args| {
            if let Some(args) = args.as_ref() {
                if let Some(action) = button_action(args.Button()?) {
                    if let Some(push) = &push_buttons {
                        let _ = push.send(action);
                    } else {
                        let _ = from_buttons.try_send(action);
                    }
                }
            }
            Ok(())
        }))?;
        let seek = controls.PlaybackPositionChangeRequested(&TypedEventHandler::<
            SystemMediaTransportControls,
            PlaybackPositionChangeRequestedEventArgs,
        >::new(move |_, args| {
            if let Some(args) = args.as_ref() {
                let position = (args.RequestedPlaybackPosition()?.Duration as f64
                    / TICKS_PER_SECOND)
                    .clamp(0.0, 7.0 * 86400.0);
                let action = Action::Seek { position };
                if let Some(push) = &push_sender {
                    let _ = push.send(action);
                } else {
                    let _ = sender.try_send(action);
                }
            }
            Ok(())
        }))?;
        Ok(Self {
            controls,
            button,
            seek,
            actions,
            current: None,
            _player: player,
            _apartment: apartment,
        })
    }

    pub fn update(&mut self, state: State) -> Result<Vec<Action>> {
        let old = self.current.as_ref();
        let same_track = old.is_some_and(|old| old.id == state.id);
        if !same_track
            || state.artwork.is_some()
            || old.is_some_and(|old| {
                (&old.title, &old.artist, &old.album) != (&state.title, &state.artist, &state.album)
            })
        {
            self.metadata(&state, same_track)?;
        }
        if old.is_none_or(|old| old.status != state.status) {
            self.controls.SetPlaybackStatus(match state.status {
                Status::Playing => MediaPlaybackStatus::Playing,
                Status::Paused => MediaPlaybackStatus::Paused,
                Status::Stopped => MediaPlaybackStatus::Stopped,
            })?;
        }
        if !same_track
            || old
                .is_some_and(|old| old.position != state.position || old.duration != state.duration)
        {
            self.timeline(&state)?;
        }
        if old.is_none() {
            self.controls.SetIsEnabled(true)?;
        }
        self.current = Some(state);
        let actions = self
            .actions
            .try_iter()
            .filter(|action| same_track || !matches!(action, Action::Seek { .. }))
            .collect();
        Ok(actions)
    }

    fn metadata(&self, state: &State, same_track: bool) -> Result<()> {
        let display = self.controls.DisplayUpdater()?;
        if !same_track {
            display.ClearAll()?;
        }
        display.SetType(MediaPlaybackType::Music)?;
        let music = display.MusicProperties()?;
        music.SetTitle(&HSTRING::from(&state.title))?;
        music.SetArtist(&HSTRING::from(&state.artist))?;
        music.SetAlbumTitle(&HSTRING::from(&state.album))?;
        if let Some(encoded) = state.artwork.as_ref() {
            if let Err(error) = artwork::set_thumbnail(&display, encoded) {
                eprintln!("Windows media artwork unavailable: {error}");
            }
        }
        display.Update()
    }

    fn timeline(&self, state: &State) -> Result<()> {
        let properties = SystemMediaTransportControlsTimelineProperties::new()?;
        let duration = ticks(state.duration);
        properties.SetEndTime(duration)?;
        properties.SetMaxSeekTime(duration)?;
        properties.SetPosition(ticks(state.position.min(state.duration)))?;
        self.controls.UpdateTimelineProperties(&properties)
    }
}

impl Drop for Controller {
    fn drop(&mut self) {
        if let Err(error) = self.controls.SetIsEnabled(false) {
            eprintln!("Native media session could not be disabled: {error}");
        }
        let _ = self.controls.RemoveButtonPressed(self.button);
        let _ = self
            .controls
            .RemovePlaybackPositionChangeRequested(self.seek);
    }
}

fn button_action(button: SystemMediaTransportControlsButton) -> Option<Action> {
    use SystemMediaTransportControlsButton as Button;
    Some(match button {
        Button::Play => Action::Play,
        Button::Pause => Action::Pause,
        Button::Next => Action::Next,
        Button::Previous => Action::Previous,
        Button::Stop => Action::Stop,
        _ => return None,
    })
}

fn ticks(seconds: f64) -> TimeSpan {
    TimeSpan {
        Duration: (seconds * TICKS_PER_SECOND).round() as i64,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn maps_native_buttons_and_timeline_units() {
        assert!(matches!(
            button_action(SystemMediaTransportControlsButton::Next),
            Some(Action::Next)
        ));
        assert!(matches!(
            button_action(SystemMediaTransportControlsButton::Pause),
            Some(Action::Pause)
        ));
        assert!(button_action(SystemMediaTransportControlsButton::Rewind).is_none());
        assert_eq!(ticks(1.25).Duration, 12_500_000);
    }
}
