mod artwork;
mod main_loop;

pub use main_loop::attach_main_loop;

use super::{Action, State, Status};
use block2::RcBlock;
use objc2::{rc::Retained, runtime::AnyObject, ClassType};
use objc2_foundation::{NSMutableDictionary, NSNumber, NSString};
use objc2_media_player::{
    MPChangePlaybackPositionCommandEvent, MPMediaItemArtwork, MPMediaItemPropertyAlbumTitle,
    MPMediaItemPropertyArtist, MPMediaItemPropertyArtwork, MPMediaItemPropertyPlaybackDuration,
    MPMediaItemPropertyTitle, MPNowPlayingInfoCenter, MPNowPlayingInfoMediaType,
    MPNowPlayingInfoPropertyDefaultPlaybackRate, MPNowPlayingInfoPropertyElapsedPlaybackTime,
    MPNowPlayingInfoPropertyExternalContentIdentifier, MPNowPlayingInfoPropertyIsLiveStream,
    MPNowPlayingInfoPropertyMediaType, MPNowPlayingInfoPropertyPlaybackRate,
    MPNowPlayingPlaybackState, MPRemoteCommand, MPRemoteCommandCenter, MPRemoteCommandEvent,
    MPRemoteCommandHandlerStatus,
};
use std::{
    ptr::NonNull,
    sync::{
        atomic::{AtomicU8, Ordering},
        mpsc::{self, Receiver, Sender, SyncSender},
        Arc,
    },
    time::Instant,
};

const MAX_SEEK_SECS: f64 = 7.0 * 86_400.0;
const PLAYING_DRIFT_THRESHOLD_SECS: f64 = 0.5;
const PAUSED_DRIFT_THRESHOLD_SECS: f64 = 0.5;

#[derive(Default)]
pub(super) struct Session;

impl Session {
    pub fn update(
        &mut self,
        state: State,
        action_sender: Option<Sender<Action>>,
    ) -> Result<Vec<Action>, String> {
        // The desktop host receives commands directly. Only polling clients
        // need a synchronous reply from the AppKit main loop.
        if let Some(sender) = action_sender {
            main_loop::dispatch_async(move || {
                Controller::update_global(state, Some(sender));
            })?;
            return Ok(Vec::new());
        }
        main_loop::dispatch_sync(move || Controller::update_global(state, None))
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        let _ = main_loop::dispatch_async(Controller::uninstall);
    }
}

/// Immediately uninstalls any active macOS media session controller when called on
/// the main thread (e.g. during Tauri app exit), after draining pending queued tasks.
pub fn shutdown_main_thread() {
    main_loop::drain_if_main_thread();
    if objc2::MainThreadMarker::new().is_some() {
        objc2::rc::autoreleasepool(|_| Controller::uninstall());
    } else {
        let _ = main_loop::dispatch_async(Controller::uninstall);
    }
}

struct RegisteredCommand {
    command: Retained<MPRemoteCommand>,
    token: Retained<AnyObject>,
}

#[derive(Clone, PartialEq)]
struct PublishedState {
    id: String,
    title: String,
    artist: String,
    album: String,
    duration: f64,
    rate: f64,
    status: Status,
    position: f64,
    published_at: Instant,
}

impl PublishedState {
    fn from_state(state: &State, published_at: Instant) -> Self {
        Self {
            id: state.id.clone(),
            title: state.title.clone(),
            artist: state.artist.clone(),
            album: state.album.clone(),
            duration: state.duration,
            rate: state.rate,
            status: state.status,
            position: state.position,
            published_at,
        }
    }
}

fn should_republish(
    prev: Option<&PublishedState>,
    next: &State,
    has_new_artwork: bool,
    now: Instant,
) -> bool {
    let Some(prev) = prev else {
        return true;
    };
    if has_new_artwork
        || prev.id != next.id
        || prev.title != next.title
        || prev.artist != next.artist
        || prev.album != next.album
        || prev.status != next.status
        || (prev.rate - next.rate).abs() > f64::EPSILON
        || (prev.duration - next.duration).abs() > f64::EPSILON
    {
        return true;
    }
    if next.status == Status::Playing {
        let elapsed = now
            .saturating_duration_since(prev.published_at)
            .as_secs_f64();
        let expected = prev.position + elapsed * prev.rate;
        return (next.position - expected).abs() > PLAYING_DRIFT_THRESHOLD_SECS;
    }
    (next.position - prev.position).abs() > PAUSED_DRIFT_THRESHOLD_SECS
}

struct Controller {
    commands: Vec<RegisteredCommand>,
    actions: Receiver<Action>,
    status: Arc<AtomicU8>,
    current_id: Option<String>,
    artwork: Option<Retained<MPMediaItemArtwork>>,
    last_published: Option<PublishedState>,
}

thread_local! {
    static CONTROLLER: std::cell::RefCell<Option<Controller>> = const { std::cell::RefCell::new(None) };
}

impl Controller {
    fn uninstall() {
        CONTROLLER.with(|slot| {
            let _ = slot.borrow_mut().take();
        });
    }

    fn update_global(state: State, action_sender: Option<Sender<Action>>) -> Vec<Action> {
        CONTROLLER.with(|slot| {
            let mut slot = slot.borrow_mut();
            let controller = slot.get_or_insert_with(|| Self::new(action_sender));
            controller.update(state)
        })
    }

    fn new(push_sender: Option<Sender<Action>>) -> Self {
        let (sender, actions) = mpsc::sync_channel(16);
        let status = Arc::new(AtomicU8::new(encode_status(Status::Stopped)));
        let center = unsafe { MPRemoteCommandCenter::sharedCommandCenter() };
        let mut commands = Vec::with_capacity(7);

        commands.push(register_action(
            unsafe { center.playCommand() },
            sender.clone(),
            push_sender.clone(),
            Action::Play,
        ));
        commands.push(register_action(
            unsafe { center.pauseCommand() },
            sender.clone(),
            push_sender.clone(),
            Action::Pause,
        ));
        commands.push(register_toggle(
            unsafe { center.togglePlayPauseCommand() },
            sender.clone(),
            push_sender.clone(),
            Arc::clone(&status),
        ));
        commands.push(register_action(
            unsafe { center.nextTrackCommand() },
            sender.clone(),
            push_sender.clone(),
            Action::Next,
        ));
        commands.push(register_action(
            unsafe { center.previousTrackCommand() },
            sender.clone(),
            push_sender.clone(),
            Action::Previous,
        ));
        commands.push(register_action(
            unsafe { center.stopCommand() },
            sender.clone(),
            push_sender.clone(),
            Action::Stop,
        ));
        commands.push(register_seek(
            unsafe { center.changePlaybackPositionCommand() }.into_super(),
            sender,
            push_sender,
        ));

        Self {
            commands,
            actions,
            status,
            current_id: None,
            artwork: None,
            last_published: None,
        }
    }

    fn update(&mut self, state: State) -> Vec<Action> {
        let same_track = self.current_id.as_deref() == Some(state.id.as_str());
        if !same_track {
            self.artwork = None;
        }
        let mut has_new_artwork = false;
        if let Some(encoded) = state.artwork.as_deref() {
            match artwork::build_artwork(encoded) {
                Ok(art) => {
                    self.artwork = Some(art);
                    has_new_artwork = true;
                }
                Err(error) => eprintln!("macOS media artwork unavailable: {error}"),
            }
        }
        self.status
            .store(encode_status(state.status), Ordering::Relaxed);
        let now = Instant::now();
        if should_republish(self.last_published.as_ref(), &state, has_new_artwork, now) {
            self.publish_now_playing(&state);
            self.last_published = Some(PublishedState::from_state(&state, now));
        }
        self.current_id = Some(state.id);
        self.actions
            .try_iter()
            .filter(|action| same_track || !matches!(action, Action::Seek { .. }))
            .collect()
    }

    fn publish_now_playing(&self, state: &State) {
        unsafe {
            let center = MPNowPlayingInfoCenter::defaultCenter();
            if state.status == Status::Stopped {
                center.setNowPlayingInfo(None);
                center.setPlaybackState(MPNowPlayingPlaybackState::Stopped);
                return;
            }

            let dict: Retained<NSMutableDictionary<NSString, AnyObject>> =
                NSMutableDictionary::new();
            let timing = now_playing_timing(state);
            insert_str(&dict, MPMediaItemPropertyTitle, &state.title);
            insert_str(&dict, MPMediaItemPropertyArtist, &state.artist);
            insert_str(&dict, MPMediaItemPropertyAlbumTitle, &state.album);
            insert_str(
                &dict,
                MPNowPlayingInfoPropertyExternalContentIdentifier,
                &state.id,
            );
            insert_usize(
                &dict,
                MPNowPlayingInfoPropertyMediaType,
                MPNowPlayingInfoMediaType::Audio.0,
            );
            insert_bool(
                &dict,
                MPNowPlayingInfoPropertyIsLiveStream,
                timing.is_live_stream,
            );
            if let Some(duration) = timing.duration {
                insert_f64(&dict, MPMediaItemPropertyPlaybackDuration, duration);
            }
            insert_f64(
                &dict,
                MPNowPlayingInfoPropertyElapsedPlaybackTime,
                timing.elapsed,
            );
            insert_f64(&dict, MPNowPlayingInfoPropertyDefaultPlaybackRate, 1.0);
            insert_f64(&dict, MPNowPlayingInfoPropertyPlaybackRate, timing.rate);
            if let Some(artwork) = &self.artwork {
                let obj: &AnyObject = artwork.as_ref();
                dict.setObject_forKey(
                    obj,
                    objc2::runtime::ProtocolObject::from_ref(MPMediaItemPropertyArtwork),
                );
            }
            center.setNowPlayingInfo(Some(dict.as_super()));
            center.setPlaybackState(match state.status {
                Status::Playing => MPNowPlayingPlaybackState::Playing,
                Status::Paused => MPNowPlayingPlaybackState::Paused,
                Status::Stopped => MPNowPlayingPlaybackState::Stopped,
            });
        }
    }
}

impl Drop for Controller {
    fn drop(&mut self) {
        unsafe {
            let center = MPNowPlayingInfoCenter::defaultCenter();
            center.setNowPlayingInfo(None);
            center.setPlaybackState(MPNowPlayingPlaybackState::Stopped);
        }
        for registered in &self.commands {
            unsafe {
                registered.command.removeTarget(Some(&*registered.token));
                registered.command.setEnabled(false);
            }
        }
    }
}

unsafe fn insert_str(dict: &NSMutableDictionary<NSString, AnyObject>, key: &NSString, value: &str) {
    let ns_value = NSString::from_str(value);
    let obj: &AnyObject = ns_value.as_ref();
    dict.setObject_forKey(obj, objc2::runtime::ProtocolObject::from_ref(key));
}

unsafe fn insert_f64(dict: &NSMutableDictionary<NSString, AnyObject>, key: &NSString, value: f64) {
    let ns_value = NSNumber::new_f64(value);
    let obj: &AnyObject = ns_value.as_ref();
    dict.setObject_forKey(obj, objc2::runtime::ProtocolObject::from_ref(key));
}

unsafe fn insert_usize(
    dict: &NSMutableDictionary<NSString, AnyObject>,
    key: &NSString,
    value: usize,
) {
    let ns_value = NSNumber::new_usize(value);
    let obj: &AnyObject = ns_value.as_ref();
    dict.setObject_forKey(obj, objc2::runtime::ProtocolObject::from_ref(key));
}

unsafe fn insert_bool(
    dict: &NSMutableDictionary<NSString, AnyObject>,
    key: &NSString,
    value: bool,
) {
    let ns_value = NSNumber::new_bool(value);
    let obj: &AnyObject = ns_value.as_ref();
    dict.setObject_forKey(obj, objc2::runtime::ProtocolObject::from_ref(key));
}

#[derive(Debug, PartialEq)]
struct NowPlayingTiming {
    duration: Option<f64>,
    elapsed: f64,
    rate: f64,
    is_live_stream: bool,
}

fn now_playing_timing(state: &State) -> NowPlayingTiming {
    let is_live_stream = state.duration <= 0.0;
    let duration = (!is_live_stream).then_some(state.duration);
    let elapsed = match duration {
        Some(limit) => state.position.clamp(0.0, limit),
        None => state.position.max(0.0),
    };
    let rate = if state.status == Status::Playing {
        state.rate
    } else {
        0.0
    };
    NowPlayingTiming {
        duration,
        elapsed,
        rate,
        is_live_stream,
    }
}

fn emit_action(sender: &SyncSender<Action>, push_sender: Option<&Sender<Action>>, action: Action) {
    if let Some(push) = push_sender {
        let _ = push.send(action);
    } else {
        let _ = sender.try_send(action);
    }
}

fn register_action(
    command: Retained<MPRemoteCommand>,
    sender: SyncSender<Action>,
    push_sender: Option<Sender<Action>>,
    action: Action,
) -> RegisteredCommand {
    let handler = RcBlock::new(
        move |_event: NonNull<MPRemoteCommandEvent>| -> MPRemoteCommandHandlerStatus {
            emit_action(&sender, push_sender.as_ref(), action.clone());
            MPRemoteCommandHandlerStatus::Success
        },
    );
    unsafe {
        command.setEnabled(true);
        let token = command.addTargetWithHandler(&handler);
        RegisteredCommand { command, token }
    }
}

fn register_toggle(
    command: Retained<MPRemoteCommand>,
    sender: SyncSender<Action>,
    push_sender: Option<Sender<Action>>,
    status: Arc<AtomicU8>,
) -> RegisteredCommand {
    let handler = RcBlock::new(
        move |_event: NonNull<MPRemoteCommandEvent>| -> MPRemoteCommandHandlerStatus {
            let action = toggle_action(status.load(Ordering::Relaxed));
            emit_action(&sender, push_sender.as_ref(), action);
            MPRemoteCommandHandlerStatus::Success
        },
    );
    unsafe {
        command.setEnabled(true);
        let token = command.addTargetWithHandler(&handler);
        RegisteredCommand { command, token }
    }
}

fn register_seek(
    command: Retained<MPRemoteCommand>,
    sender: SyncSender<Action>,
    push_sender: Option<Sender<Action>>,
) -> RegisteredCommand {
    let handler = RcBlock::new(
        move |event: NonNull<MPRemoteCommandEvent>| -> MPRemoteCommandHandlerStatus {
            let event_ref = unsafe { event.as_ref() };
            if let Some(seek_event) =
                event_ref.downcast_ref::<MPChangePlaybackPositionCommandEvent>()
            {
                let position = clamp_seek_position(unsafe { seek_event.positionTime() });
                emit_action(&sender, push_sender.as_ref(), Action::Seek { position });
                MPRemoteCommandHandlerStatus::Success
            } else {
                MPRemoteCommandHandlerStatus::CommandFailed
            }
        },
    );
    unsafe {
        command.setEnabled(true);
        let token = command.addTargetWithHandler(&handler);
        RegisteredCommand { command, token }
    }
}

fn encode_status(status: Status) -> u8 {
    match status {
        Status::Playing => 1,
        Status::Paused => 2,
        Status::Stopped => 0,
    }
}

fn toggle_action(encoded: u8) -> Action {
    if encoded == 1 {
        Action::Pause
    } else {
        Action::Play
    }
}

fn clamp_seek_position(position: f64) -> f64 {
    if position.is_finite() {
        position.clamp(0.0, MAX_SEEK_SECS)
    } else {
        0.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_actions_do_not_require_polling_or_duplicate_on_update() {
        let (tx, polled) = mpsc::sync_channel(1);
        let (push, pushed) = mpsc::channel();
        emit_action(&tx, Some(&push), Action::Pause);
        assert!(matches!(pushed.try_recv(), Ok(Action::Pause)));
        assert!(polled.try_recv().is_err());
        emit_action(&tx, None, Action::Play);
        assert!(matches!(polled.try_recv(), Ok(Action::Play)));
    }

    #[test]
    fn toggle_action_respects_playing_status() {
        assert!(matches!(
            toggle_action(encode_status(Status::Playing)),
            Action::Pause
        ));
        assert!(matches!(
            toggle_action(encode_status(Status::Paused)),
            Action::Play
        ));
        assert!(matches!(
            toggle_action(encode_status(Status::Stopped)),
            Action::Play
        ));
    }

    #[test]
    fn clamps_seek_positions() {
        assert_eq!(clamp_seek_position(-5.0), 0.0);
        assert_eq!(clamp_seek_position(42.5), 42.5);
        assert_eq!(clamp_seek_position(f64::NAN), 0.0);
        assert_eq!(clamp_seek_position(MAX_SEEK_SECS + 100.0), MAX_SEEK_SECS);
    }

    #[test]
    fn should_republish_skips_steady_playback_and_detects_changes() {
        use std::time::Duration;

        let make_state = |id: &str, status: Status, position: f64, rate: f64| State {
            id: id.into(),
            title: "Song".into(),
            artist: "Artist".into(),
            album: "Album".into(),
            duration: 240.0,
            position,
            rate,
            status,
            artwork: None,
        };

        let t0 = Instant::now();
        let base = make_state("track-1", Status::Playing, 10.0, 1.0);
        assert!(should_republish(None, &base, false, t0));

        let published = PublishedState::from_state(&base, t0);
        let steady = make_state("track-1", Status::Playing, 10.25, 1.0);
        assert!(!should_republish(
            Some(&published),
            &steady,
            false,
            t0 + Duration::from_millis(250),
        ));

        let seeked = make_state("track-1", Status::Playing, 45.0, 1.0);
        assert!(should_republish(
            Some(&published),
            &seeked,
            false,
            t0 + Duration::from_millis(250),
        ));

        let sped_up = make_state("track-1", Status::Playing, 10.25, 1.5);
        assert!(should_republish(
            Some(&published),
            &sped_up,
            false,
            t0 + Duration::from_millis(250),
        ));

        let published_fast = PublishedState::from_state(&sped_up, t0);
        let steady_fast = make_state("track-1", Status::Playing, 11.75, 1.5);
        assert!(!should_republish(
            Some(&published_fast),
            &steady_fast,
            false,
            t0 + Duration::from_secs(1),
        ));

        let paused = make_state("track-1", Status::Paused, 10.0, 1.0);
        assert!(should_republish(Some(&published), &paused, false, t0));

        let next_track = make_state("track-2", Status::Playing, 10.0, 1.0);
        assert!(should_republish(Some(&published), &next_track, false, t0));

        assert!(should_republish(Some(&published), &base, true, t0));
    }

    #[test]
    fn now_playing_timing_handles_finite_paused_and_live_tracks() {
        let finite_playing = State {
            id: "track-1".into(),
            title: "Song".into(),
            artist: "Artist".into(),
            album: "Album".into(),
            duration: 180.0,
            position: 200.0,
            rate: 1.25,
            status: Status::Playing,
            artwork: None,
        };
        assert_eq!(
            now_playing_timing(&finite_playing),
            NowPlayingTiming {
                duration: Some(180.0),
                elapsed: 180.0,
                rate: 1.25,
                is_live_stream: false,
            }
        );

        let paused = State {
            status: Status::Paused,
            position: 42.0,
            ..finite_playing
        };
        assert_eq!(
            now_playing_timing(&paused),
            NowPlayingTiming {
                duration: Some(180.0),
                elapsed: 42.0,
                rate: 0.0,
                is_live_stream: false,
            }
        );

        let live = State {
            duration: 0.0,
            position: 95.5,
            rate: 1.0,
            status: Status::Playing,
            ..paused
        };
        assert_eq!(
            now_playing_timing(&live),
            NowPlayingTiming {
                duration: None,
                elapsed: 95.5,
                rate: 1.0,
                is_live_stream: true,
            }
        );
    }
}
