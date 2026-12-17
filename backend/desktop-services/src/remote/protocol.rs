use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteConfig {
    pub enabled: bool,
    pub password: String,
    pub port: u16,
    pub username: String,
    #[serde(default)]
    pub ignore_ssl: bool,
    #[serde(default)]
    pub static_dir: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteHostEvent {
    pub channel: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payload: Option<Value>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteQueueState {
    pub current_unique_id: Option<String>,
    pub items: Vec<Value>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteAccentColor {
    pub dark: String,
    pub light: String,
}

pub const REMOTE_MANIFEST_JSON: &str = r##"{
    "name": "Hibiki Remote",
    "short_name": "Hibiki Remote",
    "start_url": "/",
    "background_color": "#000100",
    "theme_color": "#E7E7E7",
    "icons": [
        {
            "src": "favicon.ico",
            "sizes": "32x32",
            "type": "image/png",
            "purpose": "maskable any"
        }
    ],
    "display": "standalone",
    "orientation": "portrait"
}"##;
