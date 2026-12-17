use music_desktop_core::{events, frame, media_session, memory_pressure, protocol};

use serde_json::Value;
use std::io;
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::Arc;
use std::thread;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

enum LoopMessage {
    Request(Value),
    AsyncResponse(Value),
    ServiceEvent(events::BackendEvent),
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
    let (async_reply_tx, async_reply_rx) = mpsc::channel::<Value>();
    let reply_fwd_tx = tx.clone();
    thread::Builder::new()
        .name("service-reply-forwarder".into())
        .spawn(move || {
            while let Ok(frame) = async_reply_rx.recv() {
                if reply_fwd_tx
                    .send(LoopMessage::AsyncResponse(frame))
                    .is_err()
                {
                    break;
                }
            }
        })?;

    let svc_event_tx = tx.clone();
    let event_sender = Arc::new(move |ev: events::BackendEvent| {
        let _ = svc_event_tx.send(LoopMessage::ServiceEvent(ev));
    });
    spawn_stdin_reader(tx)?;

    let mut session = protocol::Session::with_senders(
        format!("{}-{created}", std::process::id()),
        action_tx,
        event_sender,
    );
    let mut output = io::stdout().lock();
    let mut next_audio_poll: Option<Instant> = None;

    loop {
        let message = match session.audio_poll_interval() {
            Some(interval) => {
                let now = Instant::now();
                let deadline = match next_audio_poll {
                    Some(existing) if existing <= now + interval => existing,
                    _ => {
                        let target = now + interval;
                        next_audio_poll = Some(target);
                        target
                    }
                };
                let wait = deadline.saturating_duration_since(now);
                if wait.is_zero() {
                    None
                } else {
                    match rx.recv_timeout(wait) {
                        Ok(message) => Some(message),
                        Err(RecvTimeoutError::Timeout) => None,
                        Err(RecvTimeoutError::Disconnected) => break,
                    }
                }
            }
            None => {
                next_audio_poll = None;
                match rx.recv() {
                    Ok(message) => Some(message),
                    Err(_) => break,
                }
            }
        };

        let mut polled = false;
        match message {
            Some(LoopMessage::Request(request)) => {
                match session.dispatch_or_spawn(request, &async_reply_tx) {
                    protocol::DispatchOutcome::Immediate(response, shutdown) => {
                        write_json(&mut output, &response)?;
                        if shutdown {
                            break;
                        }
                        for event in session.poll_audio_events() {
                            write_json(&mut output, &event)?;
                        }
                        polled = true;
                    }
                    protocol::DispatchOutcome::Deferred => {}
                }
            }
            Some(LoopMessage::AsyncResponse(response)) => {
                write_json(&mut output, &response)?;
            }
            Some(LoopMessage::ServiceEvent(ev)) => {
                if let Some(frame) = session.service_event_frame(ev) {
                    write_json(&mut output, &frame)?;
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
                polled = true;
            }
        }

        if polled {
            next_audio_poll = session.audio_poll_interval().map(|d| Instant::now() + d);
        } else if next_audio_poll.is_some_and(|deadline| Instant::now() >= deadline) {
            for event in session.poll_audio_events() {
                write_json(&mut output, &event)?;
            }
            next_audio_poll = session.audio_poll_interval().map(|d| Instant::now() + d);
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
