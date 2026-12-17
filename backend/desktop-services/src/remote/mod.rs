mod http;
pub mod protocol;
mod ws;

pub use http::verify_basic_header;

use crate::error::{ServiceError, ServiceResult};
use crate::remote::protocol::{RemoteAccentColor, RemoteConfig, RemoteHostEvent, RemoteQueueState};
use axum::extract::ws::{CloseFrame, Message};
use axum::Router;
use parking_lot::Mutex;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use tokio::net::TcpListener;
use tokio::sync::{mpsc, oneshot};

pub(super) type ClientTx = mpsc::UnboundedSender<Message>;

pub(super) struct ConnectedClient {
    pub(super) tx: ClientTx,
    pub(super) auth: Arc<AtomicBool>,
    pub(super) alive: Arc<AtomicBool>,
}

pub(super) struct RemoteState {
    pub(super) config: Mutex<RemoteConfig>,
    pub(super) current_state: Mutex<Map<String, Value>>,
    pub(super) queue_state: Mutex<RemoteQueueState>,
    pub(super) radio_status: Mutex<Value>,
    pub(super) confirm_queue_changes: AtomicBool,
    pub(super) accent_color: Mutex<Option<RemoteAccentColor>>,
    pub(super) clients: Mutex<HashMap<u64, ConnectedClient>>,
    pub(super) next_client_id: AtomicU64,
    pub(super) pending_requests: Mutex<HashMap<String, u64>>,
    pub(super) on_host_event: Arc<dyn Fn(RemoteHostEvent) + Send + Sync>,
}

pub struct RemoteServer {
    state: Arc<RemoteState>,
    shutdown_tx: Mutex<Option<oneshot::Sender<()>>>,
    bound_addr: Mutex<Option<SocketAddr>>,
}

impl RemoteServer {
    pub fn new(on_host_event: Arc<dyn Fn(RemoteHostEvent) + Send + Sync>) -> Self {
        Self {
            state: Arc::new(RemoteState {
                config: Mutex::new(RemoteConfig {
                    enabled: false,
                    password: String::new(),
                    port: 4333,
                    username: String::new(),
                    ignore_ssl: false,
                    static_dir: String::new(),
                }),
                current_state: Mutex::new(Map::new()),
                queue_state: Mutex::new(RemoteQueueState::default()),
                radio_status: Mutex::new(json!({ "isActive": false })),
                confirm_queue_changes: AtomicBool::new(true),
                accent_color: Mutex::new(None),
                clients: Mutex::new(HashMap::new()),
                next_client_id: AtomicU64::new(1),
                pending_requests: Mutex::new(HashMap::new()),
                on_host_event,
            }),
            shutdown_tx: Mutex::new(None),
            bound_addr: Mutex::new(None),
        }
    }

    pub fn bound_addr(&self) -> Option<SocketAddr> {
        *self.bound_addr.lock()
    }

    pub async fn apply_config(&self, config: RemoteConfig) -> ServiceResult<Option<SocketAddr>> {
        let enabled = config.enabled;
        *self.state.config.lock() = config;
        if enabled {
            self.start_server().await.map(Some)
        } else {
            self.shutdown(4000);
            Ok(None)
        }
    }

    pub fn set_port(&self, port: u16) {
        self.state.config.lock().port = port;
    }

    pub fn set_username(&self, username: String) {
        self.state.config.lock().username = username;
        self.close_all_clients(4002, "Credentials changed");
    }

    pub fn set_password(&self, password: String) {
        self.state.config.lock().password = password;
        self.close_all_clients(4002, "Credentials changed");
    }

    pub fn shutdown(&self, close_code: u16) {
        self.close_all_clients(close_code, "Server shutting down");
        if let Some(tx) = self.shutdown_tx.lock().take() {
            let _ = tx.send(());
        }
        *self.bound_addr.lock() = None;
    }

    async fn start_server(&self) -> ServiceResult<SocketAddr> {
        self.shutdown(4002);
        let port = self.state.config.lock().port;
        let listener = TcpListener::bind(("0.0.0.0", port))
            .await
            .map_err(|e| ServiceError::Other(e.to_string()))?;
        let addr = listener.local_addr()?;
        *self.bound_addr.lock() = Some(addr);

        let (tx, rx) = oneshot::channel::<()>();
        *self.shutdown_tx.lock() = Some(tx);

        let app = Router::new()
            .fallback(http::handle_http_or_ws)
            .with_state(self.state.clone());

        tokio::spawn(async move {
            let _ = axum::serve(listener, app)
                .with_graceful_shutdown(async {
                    let _ = rx.await;
                })
                .await;
        });
        Ok(addr)
    }

    fn close_all_clients(&self, code: u16, reason: &'static str) {
        let clients = std::mem::take(&mut *self.state.clients.lock());
        let had_clients = !clients.is_empty();
        for (_, client) in clients {
            let _ = client.tx.send(Message::Close(Some(CloseFrame {
                code,
                reason: reason.into(),
            })));
        }
        if had_clients {
            emit_client_count(&self.state);
        }
    }

    pub fn update_state_field(&self, field: &str, event: &str, value: Value) {
        self.state
            .current_state
            .lock()
            .insert(field.to_string(), value.clone());
        self.broadcast(event, value);
    }

    pub fn update_song(&self, mut song: Option<Value>, image_url: Option<String>) {
        let mut st = self.state.current_state.lock();
        let prev_id = st
            .get("song")
            .and_then(|s| s.get("id"))
            .and_then(Value::as_str)
            .map(String::from);
        if let Some(Value::Object(ref mut obj)) = song {
            obj.insert(
                "imageUrl".into(),
                image_url.map(Value::String).unwrap_or(Value::Null),
            );
        }
        let next_id = song
            .as_ref()
            .and_then(|s| s.get("id"))
            .and_then(Value::as_str)
            .map(String::from);
        let changed = prev_id != next_id;
        match &song {
            Some(v) => {
                st.insert("song".into(), v.clone());
            }
            None => {
                st.remove("song");
            }
        }
        drop(st);
        if changed {
            self.broadcast("song", song.unwrap_or(Value::Null));
        }
    }

    pub fn update_favorite(&self, favorite: bool, server_id: &str, ids: &[String]) {
        let mut st = self.state.current_state.lock();
        let Some(Value::Object(song)) = st.get_mut("song") else {
            return;
        };
        if song.get("_serverId").and_then(Value::as_str) != Some(server_id) {
            return;
        }
        let Some(cur_id) = song.get("id").and_then(Value::as_str).map(String::from) else {
            return;
        };
        if ids.iter().any(|id| id == &cur_id) {
            song.insert("userFavorite".into(), json!(favorite));
            drop(st);
            self.broadcast("favorite", json!({ "favorite": favorite, "id": cur_id }));
        }
    }

    pub fn update_rating(&self, rating: f64, server_id: &str, ids: &[String]) {
        let mut st = self.state.current_state.lock();
        let Some(Value::Object(song)) = st.get_mut("song") else {
            return;
        };
        if song.get("_serverId").and_then(Value::as_str) != Some(server_id) {
            return;
        }
        let Some(cur_id) = song.get("id").and_then(Value::as_str).map(String::from) else {
            return;
        };
        if ids.iter().any(|id| id == &cur_id) {
            song.insert("userRating".into(), json!(rating));
            drop(st);
            self.broadcast("rating", json!({ "id": cur_id, "rating": rating }));
        }
    }

    pub fn update_queue(&self, queue: RemoteQueueState) {
        let should_broadcast = self.has_active_clients();
        let val = should_broadcast.then(|| serde_json::to_value(&queue).unwrap_or(Value::Null));
        *self.state.queue_state.lock() = queue;
        if let Some(val) = val {
            self.broadcast("queue-state", val);
        }
    }

    pub fn update_queue_current(&self, current_unique_id: Option<String>) {
        let should_broadcast = self.has_active_clients();
        let val = {
            let mut guard = self.state.queue_state.lock();
            guard.current_unique_id = current_unique_id;
            should_broadcast.then(|| serde_json::to_value(&*guard).unwrap_or(Value::Null))
        };
        if let Some(val) = val {
            self.broadcast("queue-state", val);
        }
    }

    pub fn update_radio_status(&self, status: Value) {
        *self.state.radio_status.lock() = status.clone();
        self.broadcast("radio-status", status);
    }

    pub fn update_confirm_queue_changes(&self, enabled: bool) {
        self.state
            .confirm_queue_changes
            .store(enabled, Ordering::Relaxed);
        self.broadcast("confirm-queue-changes-setting", json!(enabled));
    }

    pub fn update_accent_color(&self, color: RemoteAccentColor) {
        let val = serde_json::to_value(&color).unwrap_or(Value::Null);
        *self.state.accent_color.lock() = Some(color);
        self.broadcast("accent-color", val);
    }

    pub fn respond_to_request(&self, request_id: &str, event: &str, data: Value) {
        let Some(client_id) = self.state.pending_requests.lock().remove(request_id) else {
            return;
        };
        if let Some(client) = self.state.clients.lock().get(&client_id) {
            if client.auth.load(Ordering::Relaxed) && client.alive.load(Ordering::Relaxed) {
                let text = json!({ "data": data, "event": event }).to_string();
                let _ = client.tx.send(Message::Text(text.into()));
            }
        }
    }

    pub fn active_client_count(&self) -> usize {
        active_client_count(&self.state)
    }

    fn has_active_clients(&self) -> bool {
        self.active_client_count() > 0
    }

    fn broadcast(&self, event: &str, data: Value) {
        broadcast_state(&self.state, event, data);
    }
}

pub(super) fn active_client_count(state: &RemoteState) -> usize {
    state
        .clients
        .lock()
        .values()
        .filter(|c| c.auth.load(Ordering::Relaxed) && c.alive.load(Ordering::Relaxed))
        .count()
}

pub(super) fn emit_client_count(state: &RemoteState) {
    let count = active_client_count(state);
    (state.on_host_event)(RemoteHostEvent {
        channel: "remote-clients-changed".to_string(),
        payload: Some(json!({ "count": count })),
    });
}

pub(super) fn broadcast_state(state: &RemoteState, event: &str, data: Value) {
    let clients = state.clients.lock();
    let active_txs: Vec<ClientTx> = clients
        .values()
        .filter(|c| c.auth.load(Ordering::Relaxed) && c.alive.load(Ordering::Relaxed))
        .map(|c| c.tx.clone())
        .collect();
    drop(clients);
    if active_txs.is_empty() {
        return;
    }
    let payload = json!({ "data": data, "event": event }).to_string();
    for tx in active_txs {
        let _ = tx.send(Message::Text(payload.clone().into()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::StatusCode;
    use base64::{engine::general_purpose::STANDARD as BASE64, Engine};

    #[tokio::test]
    async fn serves_http_with_basic_auth_and_routes_ws_events() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("index.html"), "<html>ok</html>").unwrap();

        let captured = Arc::new(Mutex::new(Vec::<RemoteHostEvent>::new()));
        let captured_cb = captured.clone();
        let server = RemoteServer::new(Arc::new(move |ev| {
            captured_cb.lock().push(ev);
        }));
        let addr = server
            .apply_config(RemoteConfig {
                enabled: true,
                password: "secret".into(),
                port: 0,
                username: "hibiki".into(),
                ignore_ssl: false,
                static_dir: dir.path().to_string_lossy().into_owned(),
            })
            .await
            .unwrap()
            .unwrap();

        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let unauth = client
            .get(format!("http://127.0.0.1:{}/", addr.port()))
            .send()
            .await
            .unwrap();
        assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);

        let auth_hdr = format!("Basic {}", BASE64.encode("hibiki:secret"));
        let ok = client
            .get(format!("http://127.0.0.1:{}/", addr.port()))
            .header("Authorization", &auth_hdr)
            .send()
            .await
            .unwrap();
        assert_eq!(ok.status(), StatusCode::OK);
        assert_eq!(ok.text().await.unwrap(), "<html>ok</html>");
        assert!(verify_basic_header(Some(&auth_hdr), "hibiki", "secret"));
        assert!(!verify_basic_header(Some(&auth_hdr), "hibiki", "wrong"));

        server.shutdown(4000);
    }

    #[test]
    fn update_queue_current_preserves_items_and_reports_zero_clients() {
        let events = Arc::new(Mutex::new(Vec::<RemoteHostEvent>::new()));
        let events_cb = Arc::clone(&events);
        let server = RemoteServer::new(Arc::new(move |ev| {
            events_cb.lock().push(ev);
        }));
        assert!(!server.has_active_clients());
        assert_eq!(server.active_client_count(), 0);

        emit_client_count(&server.state);
        {
            let recorded = events.lock();
            assert_eq!(recorded.len(), 1);
            assert_eq!(recorded[0].channel, "remote-clients-changed");
            assert_eq!(recorded[0].payload, Some(json!({ "count": 0 })));
        }

        server.update_queue(RemoteQueueState {
            current_unique_id: Some("u1".into()),
            items: vec![
                json!({ "id": "s1", "uniqueId": "u1" }),
                json!({ "id": "s2", "uniqueId": "u2" }),
            ],
        });
        {
            let guard = server.state.queue_state.lock();
            assert_eq!(guard.current_unique_id.as_deref(), Some("u1"));
            assert_eq!(guard.items.len(), 2);
        }

        server.update_queue_current(Some("u2".into()));
        {
            let guard = server.state.queue_state.lock();
            assert_eq!(guard.current_unique_id.as_deref(), Some("u2"));
            assert_eq!(guard.items.len(), 2);
        }
    }
}
