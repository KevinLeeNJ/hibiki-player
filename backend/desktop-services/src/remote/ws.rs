use super::http::{handle_proxy_request, verify_basic_header};
use super::protocol::RemoteHostEvent;
use super::{broadcast_state, emit_client_count, ClientTx, ConnectedClient, RemoteState};
use axum::extract::ws::{CloseFrame, Message, WebSocket};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc;

const PING_INTERVAL_SECS: u64 = 10;
const AUTH_TIMEOUT_SECS: u64 = 10;
const REQUEST_TIMEOUT_SECS: u64 = 15;

pub(super) async fn handle_ws(state: Arc<RemoteState>, socket: WebSocket) {
    let client_id = state.next_client_id.fetch_add(1, Ordering::Relaxed);
    let (mut sink, mut stream) = socket.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<Message>();
    let needs_auth = {
        let cfg = state.config.lock();
        !cfg.username.is_empty() || !cfg.password.is_empty()
    };
    let auth = Arc::new(AtomicBool::new(!needs_auth));
    let alive = Arc::new(AtomicBool::new(true));

    state.clients.lock().insert(
        client_id,
        ConnectedClient {
            tx: tx.clone(),
            auth: auth.clone(),
            alive: alive.clone(),
        },
    );

    if !needs_auth {
        emit_client_count(&state);
        send_initial_state(&state, &tx);
    } else {
        let auth_check = auth.clone();
        let tx_timeout = tx.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(AUTH_TIMEOUT_SECS)).await;
            if !auth_check.load(Ordering::Relaxed) {
                let _ = tx_timeout.send(Message::Close(Some(CloseFrame {
                    code: 4004,
                    reason: "Authentication timed out".into(),
                })));
            }
        });
    }

    let send_task = tokio::spawn(async move {
        while let Some(msg) = rx.recv().await {
            if sink.send(msg).await.is_err() {
                break;
            }
        }
    });

    let alive_hb = alive.clone();
    let tx_hb = tx.clone();
    let hb_task = tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(PING_INTERVAL_SECS));
        interval.tick().await;
        loop {
            interval.tick().await;
            if !alive_hb.swap(false, Ordering::Relaxed) {
                let _ = tx_hb.send(Message::Close(None));
                break;
            }
            if tx_hb.send(Message::Ping(Vec::new().into())).is_err() {
                break;
            }
        }
    });

    while let Some(Ok(msg)) = stream.next().await {
        match msg {
            Message::Pong(_) => alive.store(true, Ordering::Relaxed),
            Message::Text(text) => {
                if let Ok(val) = serde_json::from_str::<Value>(&text) {
                    handle_ws_json(&state, client_id, &auth, &tx, val);
                }
            }
            Message::Close(_) => break,
            _ => {}
        }
    }

    hb_task.abort();
    send_task.abort();
    let was_auth = auth.load(Ordering::Relaxed);
    state.clients.lock().remove(&client_id);
    if was_auth {
        emit_client_count(&state);
    }
}

fn send_initial_state(state: &RemoteState, tx: &ClientTx) {
    let msgs = [
        json!({ "data": Value::Object(state.current_state.lock().clone()), "event": "state" }),
        json!({ "data": *state.queue_state.lock(), "event": "queue-state" }),
        json!({ "data": state.radio_status.lock().clone(), "event": "radio-status" }),
        json!({
            "data": state.confirm_queue_changes.load(Ordering::Relaxed),
            "event": "confirm-queue-changes-setting"
        }),
    ];
    for m in msgs {
        let _ = tx.send(Message::Text(m.to_string().into()));
    }
    if let Some(accent) = state.accent_color.lock().clone() {
        let m = json!({ "data": accent, "event": "accent-color" });
        let _ = tx.send(Message::Text(m.to_string().into()));
    }
}

fn remember_request(state: &Arc<RemoteState>, request_id: String, client_id: u64) {
    state
        .pending_requests
        .lock()
        .insert(request_id.clone(), client_id);
    let st = state.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(REQUEST_TIMEOUT_SECS)).await;
        if let Some(cid) = st.pending_requests.lock().remove(&request_id) {
            if let Some(client) = st.clients.lock().get(&cid) {
                let err = json!({ "data": "Request timed out", "event": "error" });
                let _ = client.tx.send(Message::Text(err.to_string().into()));
            }
        }
    });
}

fn handle_ws_json(
    state: &Arc<RemoteState>,
    client_id: u64,
    auth: &Arc<AtomicBool>,
    tx: &ClientTx,
    json_val: Value,
) {
    let Some(event) = json_val.get("event").and_then(Value::as_str) else {
        return;
    };
    if !auth.load(Ordering::Relaxed) {
        if event == "authenticate" {
            let cfg = state.config.lock().clone();
            let ok = verify_basic_header(
                json_val.get("header").and_then(Value::as_str),
                &cfg.username,
                &cfg.password,
            );
            if ok {
                auth.store(true, Ordering::Relaxed);
                emit_client_count(state);
                send_initial_state(state, tx);
            } else {
                let _ = tx.send(Message::Close(Some(CloseFrame {
                    code: 4004,
                    reason: "Invalid credentials".into(),
                })));
            }
        }
        return;
    }

    let emit = |channel: &str, payload: Option<Value>| {
        (state.on_host_event)(RemoteHostEvent {
            channel: channel.to_string(),
            payload,
        });
    };

    match event {
        "next" => emit("renderer-player-next", None),
        "pause" => emit("renderer-player-pause", None),
        "play" => emit("renderer-player-play", None),
        "previous" => emit("renderer-player-previous", None),
        "repeat" => emit("renderer-player-toggle-repeat", None),
        "shuffle" => emit("renderer-player-toggle-shuffle", None),
        "play-radio" => emit(
            "request-play-radio",
            Some(json!({ "id": json_val.get("id") })),
        ),
        "queue-jump" => emit(
            "request-queue-jump",
            Some(json!({ "uniqueId": json_val.get("uniqueId") })),
        ),
        "remove-from-queue" => emit(
            "request-remove-from-queue",
            Some(json!({ "uniqueId": json_val.get("uniqueId") })),
        ),
        "reorder-queue" => emit(
            "request-reorder-queue",
            Some(json!({
                "edge": json_val.get("edge"),
                "targetUniqueId": json_val.get("targetUniqueId"),
                "uniqueId": json_val.get("uniqueId"),
            })),
        ),
        "position" => emit(
            "request-position",
            Some(json!({ "position": json_val.get("position") })),
        ),
        "volume" => {
            let vol = json_val
                .get("volume")
                .and_then(Value::as_f64)
                .unwrap_or(0.0)
                .clamp(0.0, 100.0);
            state
                .current_state
                .lock()
                .insert("volume".into(), json!(vol));
            broadcast_state(state, "volume", json!(vol));
            emit("request-volume", Some(json!({ "volume": vol })));
        }
        "favorite" => {
            let id = json_val.get("id").and_then(Value::as_str);
            let cur = state.current_state.lock();
            if let (Some(id), Some(song)) = (id, cur.get("song")) {
                if song.get("id").and_then(Value::as_str) == Some(id) {
                    let server_id = song.get("_serverId").cloned().unwrap_or(Value::Null);
                    drop(cur);
                    emit(
                        "request-favorite",
                        Some(json!({
                            "favorite": json_val.get("favorite"),
                            "id": id,
                            "serverId": server_id,
                        })),
                    );
                }
            }
        }
        "rating" => {
            let id = json_val.get("id").and_then(Value::as_str);
            let cur = state.current_state.lock();
            if let (Some(id), Some(song)) = (id, cur.get("song")) {
                if song.get("id").and_then(Value::as_str) == Some(id) {
                    let server_id = song.get("_serverId").cloned().unwrap_or(Value::Null);
                    drop(cur);
                    emit(
                        "request-rating",
                        Some(json!({
                            "id": id,
                            "rating": json_val.get("rating"),
                            "serverId": server_id,
                        })),
                    );
                }
            }
        }
        "add-to-playlist" => {
            if let Some(rid) = json_val.get("requestId").and_then(Value::as_str) {
                remember_request(state, rid.to_string(), client_id);
            }
            emit(
                "request-add-to-playlist",
                Some(json!({
                    "playlistId": json_val.get("playlistId"),
                    "requestId": json_val.get("requestId"),
                    "songId": json_val.get("songId"),
                })),
            );
        }
        "clear-queue" => {
            if let Some(rid) = json_val.get("requestId").and_then(Value::as_str) {
                remember_request(state, rid.to_string(), client_id);
            }
            emit(
                "request-clear-queue",
                Some(json!({ "requestId": json_val.get("requestId") })),
            );
        }
        "play-album" | "play-playlist" | "play-track" | "play-track-radio" => {
            if let Some(rid) = json_val.get("requestId").and_then(Value::as_str) {
                remember_request(state, rid.to_string(), client_id);
            }
            let channel = format!("request-{event}");
            emit(
                &channel,
                Some(json!({
                    "id": json_val.get("id"),
                    "playType": json_val.get("playType"),
                    "requestId": json_val.get("requestId"),
                })),
            );
        }
        "albums-request" | "playlists-request" | "radio-request" | "tracks-request" => {
            if let Some(rid) = json_val.get("requestId").and_then(Value::as_str) {
                remember_request(state, rid.to_string(), client_id);
            }
            let channel = format!("request-{}", event.trim_end_matches("-request"));
            emit(
                &channel,
                Some(json!({
                    "limit": json_val.get("limit"),
                    "requestId": json_val.get("requestId"),
                    "searchTerm": json_val.get("searchTerm"),
                    "startIndex": json_val.get("startIndex"),
                })),
            );
        }
        "proxy" => handle_proxy_request(state, tx.clone()),
        _ => {}
    }
}
