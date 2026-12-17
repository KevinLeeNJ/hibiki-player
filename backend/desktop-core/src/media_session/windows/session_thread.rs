use super::{Action, Controller, State};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, Sender},
        Arc, Condvar, Mutex,
    },
    thread::{self, JoinHandle},
};

type Update = Result<Vec<Action>, String>;

struct SyncRequest {
    state: State,
    reply: Sender<Update>,
}

struct AsyncSlot {
    pending: Option<State>,
    closed: bool,
}

enum Transport {
    /// Push-action mode (Tauri & Electron): coalesce updates asynchronously so
    /// WinRT SMTC cross-process COM RPC never blocks `desktop-core-host`.
    Async {
        slot: Arc<(Mutex<AsyncSlot>, Condvar)>,
        failed: Arc<AtomicBool>,
    },
    /// Pull-action mode (tests / no push sender): synchronous request/reply.
    Sync(Sender<SyncRequest>),
}

pub(in crate::media_session) struct SessionThread {
    transport: Option<Transport>,
    worker: Option<JoinHandle<()>>,
}

impl SessionThread {
    pub fn start(action_sender: Option<Sender<Action>>) -> std::io::Result<Self> {
        if let Some(push_sender) = action_sender {
            let slot = Arc::new((
                Mutex::new(AsyncSlot {
                    pending: None,
                    closed: false,
                }),
                Condvar::new(),
            ));
            let failed = Arc::new(AtomicBool::new(false));
            let worker_slot = Arc::clone(&slot);
            let worker_failed = Arc::clone(&failed);
            // CPAL device enumeration initializes the protocol thread as STA.
            // Restrict the WinRT media controller and its MTA lifetime to this worker.
            let worker = thread::Builder::new()
                .name("windows-media-session".into())
                .spawn(move || run_async(worker_slot, worker_failed, push_sender))?;
            return Ok(Self {
                transport: Some(Transport::Async { slot, failed }),
                worker: Some(worker),
            });
        }

        let (commands, requests) = mpsc::channel();
        let worker = thread::Builder::new()
            .name("windows-media-session".into())
            .spawn(move || run_sync(requests))?;
        Ok(Self {
            transport: Some(Transport::Sync(commands)),
            worker: Some(worker),
        })
    }

    pub fn update(&self, state: State) -> Update {
        match self.transport.as_ref().expect("live media session worker") {
            Transport::Async { slot, failed } => {
                if failed.load(Ordering::Acquire) {
                    return Err("Windows media session worker unavailable".to_owned());
                }
                let (lock, cvar) = &**slot;
                let mut guard = lock
                    .lock()
                    .map_err(|_| "Windows media session lock poisoned".to_owned())?;
                if guard.closed {
                    return Err("Windows media session worker stopped".to_owned());
                }
                guard.pending = Some(merge_pending_state(guard.pending.take(), state));
                cvar.notify_one();
                Ok(Vec::new())
            }
            Transport::Sync(commands) => {
                let (reply, result) = mpsc::channel();
                commands
                    .send(SyncRequest { state, reply })
                    .map_err(|_| "Windows media session worker stopped".to_owned())?;
                result
                    .recv()
                    .map_err(|_| "Windows media session response was lost".to_owned())?
            }
        }
    }
}

impl Drop for SessionThread {
    fn drop(&mut self) {
        if let Some(Transport::Async { slot, .. }) = self.transport.take() {
            let (lock, cvar) = &*slot;
            if let Ok(mut guard) = lock.lock() {
                guard.closed = true;
                cvar.notify_all();
            }
        }
        if let Some(worker) = self.worker.take() {
            if worker.join().is_err() {
                eprintln!("Windows media session worker panicked");
            }
        }
    }
}

fn merge_pending_state(previous: Option<State>, mut incoming: State) -> State {
    if let Some(prev) = previous {
        if prev.id == incoming.id && incoming.artwork.is_none() {
            incoming.artwork = prev.artwork;
        }
    }
    incoming
}

fn run_async(
    slot: Arc<(Mutex<AsyncSlot>, Condvar)>,
    failed: Arc<AtomicBool>,
    action_sender: Sender<Action>,
) {
    let (lock, cvar) = &*slot;
    let first = {
        let Ok(mut guard) = lock.lock() else {
            failed.store(true, Ordering::Release);
            return;
        };
        loop {
            if let Some(state) = guard.pending.take() {
                break state;
            }
            if guard.closed {
                return;
            }
            let Ok(next) = cvar.wait(guard) else {
                failed.store(true, Ordering::Release);
                return;
            };
            guard = next;
        }
    };

    let mut controller = match Controller::new(Some(action_sender)) {
        Ok(controller) => controller,
        Err(error) => {
            eprintln!("Windows media session initialization failed: {error}");
            failed.store(true, Ordering::Release);
            return;
        }
    };

    let mut current = Some(first);
    while let Some(state) = current {
        if let Err(error) = controller.update(state) {
            eprintln!("Windows media session update failed: {error}");
        }
        let Ok(mut guard) = lock.lock() else {
            break;
        };
        loop {
            if let Some(next_state) = guard.pending.take() {
                current = Some(next_state);
                break;
            }
            if guard.closed {
                current = None;
                break;
            }
            let Ok(next) = cvar.wait(guard) else {
                current = None;
                break;
            };
            guard = next;
        }
    }
}

fn run_sync(requests: Receiver<SyncRequest>) {
    let Ok(first) = requests.recv() else {
        return;
    };
    let mut controller = match Controller::new(None) {
        Ok(controller) => controller,
        Err(error) => {
            let _ = first.reply.send(Err(error.to_string()));
            return;
        }
    };

    for SyncRequest { state, reply } in std::iter::once(first).chain(requests) {
        let result = controller.update(state).map_err(|error| error.to_string());
        if reply.send(result).is_err() {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::media_session::Status;

    fn make_state(id: &str, position: f64, artwork: Option<&str>) -> State {
        State {
            id: id.to_owned(),
            title: format!("Title {id}"),
            artist: "Artist".to_owned(),
            album: "Album".to_owned(),
            artwork: artwork.map(str::to_owned),
            duration: 180.0,
            position,
            rate: 1.0,
            status: Status::Playing,
        }
    }

    #[test]
    fn coalescing_preserves_unsent_artwork_for_same_track_and_replaces_on_track_change() {
        let with_art = make_state("track-1", 0.0, Some("base64-art"));
        let later_pos = make_state("track-1", 1.5, None);
        let merged = merge_pending_state(Some(with_art), later_pos);
        assert_eq!(merged.id, "track-1");
        assert_eq!(merged.position, 1.5);
        assert_eq!(merged.artwork.as_deref(), Some("base64-art"));

        let next_track = make_state("track-2", 0.0, None);
        let replaced = merge_pending_state(Some(merged), next_track);
        assert_eq!(replaced.id, "track-2");
        assert_eq!(replaced.artwork, None);
    }
}
