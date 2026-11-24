use crate::StoreError;
use serde::{Deserialize, Serialize};
use serde_json::Value;

const MAX_ID_BYTES: usize = 512;
/// Keeps every response below the 1 MiB backend frame limit.
const MAX_CACHE_PAYLOAD_BYTES: usize = 512 * 1024;
const MAX_SELECTION_BYTES: usize = 4 * 1024;

/// Identifies one song revision for one account on one server.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Scope {
    pub server_id: String,
    pub account_id: String,
    pub song_id: String,
    pub media_version: String,
}

/// `payload` belongs to the lyrics service; the store only tracks its lifetime.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LyricsCacheEntry {
    pub fetched_at: i64,
    pub expires_at: i64,
    pub cascade_failures: u32,
    pub payload: Value,
}

/// A user's manual lyrics choice and timing offset. It never expires.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LyricsBinding {
    pub selection: Option<Value>,
    pub offset_ms: Option<f64>,
}

impl Scope {
    pub(crate) fn validate(&self) -> Result<(), StoreError> {
        let ids = [&self.server_id, &self.account_id, &self.media_version];
        if self.server_id.is_empty() || self.song_id.is_empty() {
            return Err(StoreError::InvalidInput("scope requires server and song"));
        }
        if self.song_id.len() > MAX_ID_BYTES || ids.iter().any(|id| id.len() > MAX_ID_BYTES) {
            return Err(StoreError::InvalidInput("scope identifier is too long"));
        }
        Ok(())
    }
}

impl LyricsCacheEntry {
    pub(crate) fn payload_text(&self) -> Result<String, StoreError> {
        bounded_json(&self.payload, MAX_CACHE_PAYLOAD_BYTES)
    }
}

impl LyricsBinding {
    pub(crate) fn is_empty(&self) -> bool {
        self.selection.is_none() && self.offset_ms.is_none()
    }

    pub(crate) fn selection_text(&self) -> Result<Option<String>, StoreError> {
        self.selection
            .as_ref()
            .map(|selection| bounded_json(selection, MAX_SELECTION_BYTES))
            .transpose()
    }
}

fn bounded_json(value: &Value, limit: usize) -> Result<String, StoreError> {
    let text = serde_json::to_string(value)?;
    if text.len() > limit {
        return Err(StoreError::InvalidInput("payload is too large"));
    }
    Ok(text)
}
