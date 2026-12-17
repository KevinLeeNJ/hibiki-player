use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum TagValue {
    Single(String),
    Multiple(Vec<String>),
}

impl TagValue {
    pub(super) fn as_vec(&self) -> Vec<String> {
        match self {
            Self::Single(s) => vec![s.clone()],
            Self::Multiple(v) => v.clone(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchFileError {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    pub error: String,
    pub path: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileArtworkData {
    pub data: String,
    pub mime_type: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadLocalImageResult {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mime_type: Option<String>,
    pub success: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadSongMetadataBatchResult {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artwork_data: Option<String>,
    pub artwork_kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artwork_mime_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub failed_files: Option<Vec<BatchFileError>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_artwork: Option<HashMap<String, FileArtworkData>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_tags: Option<HashMap<String, HashMap<String, TagValue>>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub multi_value_keys: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub read_count: Option<usize>,
    pub success: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tag_summary: Option<HashMap<String, Option<TagValue>>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_count: Option<usize>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ArtworkOp {
    Clear,
    #[serde(rename_all = "camelCase")]
    Set {
        bytes: Vec<u8>,
        mime_type: String,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteSongTagsBatchResult {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub failed_files: Option<Vec<BatchFileError>>,
    pub success: bool,
}
