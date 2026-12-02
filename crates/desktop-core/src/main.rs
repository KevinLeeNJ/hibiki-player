mod events;
mod frame;
mod furigana;
mod media_session;
mod memory_pressure;
mod power_activity;
mod protocol;
mod protocol_helpers;
mod storage;

use serde_json::Value;
use std::io;
use std::sync::mpsc::{self, RecvTimeoutError};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const AUDIO_POLL_INTERVAL: Duration = Duration::from_millis(100);

enum LoopMessage {
    Request(Value),
    MediaAction(media_session::Action),
    MemoryPressure(memory_pressure::MemoryPressureLevel),
    Eof,
    StdinError(io::Error),
}

fn spawn_stdin_reader(tx: mpsc::Sender<LoopMessage>) -> io::Result<()> {
    thread::Builder::new()
        .name("protocol-stdin".into())
        .spawn(move || {
            let mut input = io::stdin().lock();
            loop {
                match frame::read_frame(&mut input) {
                    Ok(Some(body)) => match serde_json::from_slice::<Value>(&body) {
                        Ok(request) => {
                            if tx.send(LoopMessage::Request(request)).is_err() {
                                break;
                            }
                        }
                        Err(error) => {
                            let _ = tx.send(LoopMessage::StdinError(io::Error::new(
                                io::ErrorKind::InvalidData,
                                error,
                            )));
                            break;
                        }
                    },
                    Ok(None) => {
                        let _ = tx.send(LoopMessage::Eof);
                        break;
                    }
                    Err(error) => {
                        let _ = tx.send(LoopMessage::StdinError(error));
                        break;
                    }
                }
            }
        })?;
    Ok(())
}

fn spawn_media_forwarder(
    tx: mpsc::Sender<LoopMessage>,
) -> io::Result<mpsc::Sender<media_session::Action>> {
    let (action_tx, action_rx) = mpsc::channel();
    thread::Builder::new()
        .name("media-action-forwarder".into())
        .spawn(move || {
            while let Ok(action) = action_rx.recv() {
                if tx.send(LoopMessage::MediaAction(action)).is_err() {
                    break;
                }
            }
        })?;
    Ok(action_tx)
}

fn write_json(
    output: &mut impl io::Write,
    value: &Value,
) -> Result<(), Box<dyn std::error::Error>> {
    frame::write_frame(output, &serde_json::to_vec(value)?)?;
    Ok(())
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(target_os = "windows")]
    media_session::register_process_identity();
    let created = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
    let (tx, rx) = mpsc::channel();
    let pressure_tx = tx.clone();
    let _memory_pressure_monitor = memory_pressure::MemoryPressureMonitor::start(move |level| {
        let _ = pressure_tx.send(LoopMessage::MemoryPressure(level));
    });
    let action_tx = spawn_media_forwarder(tx.clone())?;
    spawn_stdin_reader(tx)?;

    let mut session = protocol::Session::with_action_sender(
        format!("{}-{created}", std::process::id()),
        action_tx,
    );
    let mut output = io::stdout().lock();

    loop {
        let message = if session.needs_audio_poll() {
            match rx.recv_timeout(AUDIO_POLL_INTERVAL) {
                Ok(message) => Some(message),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => break,
            }
        } else {
            match rx.recv() {
                Ok(message) => Some(message),
                Err(_) => break,
            }
        };

        match message {
            Some(LoopMessage::Request(request)) => {
                let (response, shutdown) = session.dispatch(request);
                write_json(&mut output, &response)?;
                if shutdown {
                    break;
                }
                for event in session.poll_audio_events() {
                    write_json(&mut output, &event)?;
                }
            }
            Some(LoopMessage::MediaAction(action)) => {
                if let Some(event) = session.media_action_frame(action) {
                    write_json(&mut output, &event)?;
                }
            }
            Some(LoopMessage::MemoryPressure(level)) => {
                if let Some(event) = session.memory_pressure_frame(level) {
                    write_json(&mut output, &event)?;
                }
            }
            Some(LoopMessage::Eof) => break,
            Some(LoopMessage::StdinError(error)) => return Err(Box::new(error)),
            None => {
                for event in session.poll_audio_events() {
                    write_json(&mut output, &event)?;
                }
            }
        }
    }
    Ok(())
}

fn main() -> std::process::ExitCode {
    #[cfg(target_os = "macos")]
    let result = media_session::run_with_main_loop(run);
    #[cfg(not(target_os = "macos"))]
    let result = run();

    match result {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("Backend stopped: {error}");
            std::process::ExitCode::FAILURE
        }
    }
}
