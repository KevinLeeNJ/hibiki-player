use super::{Action, Controller, State};
use std::{
    sync::mpsc::{self, Receiver, Sender},
    thread::{self, JoinHandle},
};

type Update = Result<Vec<Action>, String>;

struct Request {
    state: State,
    reply: Sender<Update>,
}

pub(in crate::media_session) struct SessionThread {
    commands: Option<Sender<Request>>,
    worker: Option<JoinHandle<()>>,
}

impl SessionThread {
    pub fn start(action_sender: Option<Sender<Action>>) -> std::io::Result<Self> {
        let (commands, requests) = mpsc::channel();
        // CPAL device enumeration initializes the protocol thread as STA.
        // Restrict the WinRT media controller and its MTA lifetime to this worker.
        let worker = thread::Builder::new()
            .name("windows-media-session".into())
            .spawn(move || run(requests, action_sender))?;
        Ok(Self {
            commands: Some(commands),
            worker: Some(worker),
        })
    }

    pub fn update(&self, state: State) -> Update {
        let (reply, result) = mpsc::channel();
        self.commands
            .as_ref()
            .expect("live media session worker")
            .send(Request { state, reply })
            .map_err(|_| "Windows media session worker stopped".to_owned())?;
        result
            .recv()
            .map_err(|_| "Windows media session response was lost".to_owned())?
    }
}

impl Drop for SessionThread {
    fn drop(&mut self) {
        drop(self.commands.take());
        if let Some(worker) = self.worker.take() {
            if worker.join().is_err() {
                eprintln!("Windows media session worker panicked");
            }
        }
    }
}

fn run(requests: Receiver<Request>, action_sender: Option<Sender<Action>>) {
    let Ok(first) = requests.recv() else {
        return;
    };
    let mut controller = match Controller::new(action_sender) {
        Ok(controller) => controller,
        Err(error) => {
            let _ = first.reply.send(Err(error.to_string()));
            return;
        }
    };

    for Request { state, reply } in std::iter::once(first).chain(requests) {
        let result = controller.update(state).map_err(|error| error.to_string());
        if reply.send(result).is_err() {
            break;
        }
    }
}
