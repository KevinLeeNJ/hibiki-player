use crate::error::{ServiceError, ServiceResult};
use discord_rich_presence::{activity, DiscordIpc, DiscordIpcClient};
use parking_lot::Mutex;
use serde::Deserialize;

const DEFAULT_APPLICATION_ID: &str = "1165957668758900787";

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordActivityInput {
    pub details: Option<String>,
    pub state: Option<String>,
    pub start_timestamp: Option<i64>,
    pub end_timestamp: Option<i64>,
    pub large_image_key: Option<String>,
    pub large_image_text: Option<String>,
    pub small_image_key: Option<String>,
    pub small_image_text: Option<String>,
    #[serde(rename = "type")]
    pub activity_type: Option<u8>,
    pub status_display_type: Option<u8>,
    pub buttons: Option<Vec<DiscordButtonInput>>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct DiscordButtonInput {
    pub label: String,
    pub url: String,
}

#[derive(Default)]
struct RpcState {
    client: Option<DiscordIpcClient>,
    connected: bool,
}

#[derive(Default)]
pub struct DiscordRpcService {
    state: Mutex<RpcState>,
}

impl DiscordRpcService {
    pub fn initialize(&self, client_id: Option<&str>) -> ServiceResult<()> {
        let app_id = client_id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(DEFAULT_APPLICATION_ID);
        let mut client = DiscordIpcClient::new(app_id);
        client
            .connect()
            .map_err(|e| ServiceError::Other(e.to_string()))?;
        let mut guard = self.state.lock();
        if let Some(mut prev) = guard.client.take() {
            let _ = prev.close();
        }
        guard.client = Some(client);
        guard.connected = true;
        Ok(())
    }

    pub fn is_connected(&self) -> bool {
        self.state.lock().connected
    }

    pub fn set_activity(&self, input: &DiscordActivityInput) -> ServiceResult<()> {
        let mut guard = self.state.lock();
        let Some(client) = guard.client.as_mut() else {
            return Ok(());
        };
        let mut act = activity::Activity::new();
        if let Some(details) = input.details.as_deref().filter(|s| !s.is_empty()) {
            act = act.details(details);
        }
        if let Some(state) = input.state.as_deref().filter(|s| !s.is_empty()) {
            act = act.state(state);
        }
        if input.start_timestamp.is_some() || input.end_timestamp.is_some() {
            let mut ts = activity::Timestamps::new();
            if let Some(s) = input.start_timestamp {
                ts = ts.start(s);
            }
            if let Some(e) = input.end_timestamp {
                ts = ts.end(e);
            }
            act = act.timestamps(ts);
        }
        let has_assets = input.large_image_key.is_some()
            || input.large_image_text.is_some()
            || input.small_image_key.is_some()
            || input.small_image_text.is_some();
        if has_assets {
            let mut assets = activity::Assets::new();
            if let Some(k) = input.large_image_key.as_deref() {
                assets = assets.large_image(k);
            }
            if let Some(t) = input.large_image_text.as_deref() {
                assets = assets.large_text(t);
            }
            if let Some(k) = input.small_image_key.as_deref() {
                assets = assets.small_image(k);
            }
            if let Some(t) = input.small_image_text.as_deref() {
                assets = assets.small_text(t);
            }
            act = act.assets(assets);
        }
        if let Some(kind) = input.activity_type.and_then(map_activity_type) {
            act = act.activity_type(kind);
        }
        if let Some(display) = input.status_display_type.and_then(map_status_display) {
            act = act.status_display_type(display);
        }
        if let Some(btns) = input.buttons.as_ref().filter(|b| !b.is_empty()) {
            let mapped: Vec<activity::Button<'_>> = btns
                .iter()
                .map(|b| activity::Button::new(&b.label, &b.url))
                .collect();
            act = act.buttons(mapped);
        }
        if let Err(err) = client.set_activity(act) {
            guard.connected = false;
            return Err(ServiceError::Other(err.to_string()));
        }
        Ok(())
    }

    pub fn clear_activity(&self) -> ServiceResult<()> {
        let mut guard = self.state.lock();
        if let Some(client) = guard.client.as_mut() {
            let _ = client.clear_activity();
        }
        Ok(())
    }

    pub fn quit(&self) {
        let mut guard = self.state.lock();
        guard.connected = false;
        if let Some(mut client) = guard.client.take() {
            let _ = client.close();
        }
    }
}

fn map_activity_type(code: u8) -> Option<activity::ActivityType> {
    match code {
        0 => Some(activity::ActivityType::Playing),
        2 => Some(activity::ActivityType::Listening),
        3 => Some(activity::ActivityType::Watching),
        5 => Some(activity::ActivityType::Competing),
        _ => None,
    }
}

fn map_status_display(code: u8) -> Option<activity::StatusDisplayType> {
    match code {
        0 => Some(activity::StatusDisplayType::Name),
        1 => Some(activity::StatusDisplayType::State),
        2 => Some(activity::StatusDisplayType::Details),
        _ => None,
    }
}
