pub mod autodiscover;
pub mod cover_cache;
pub mod custom_themes;
pub mod discord_rpc;
pub mod error;
pub mod furigana;
pub mod local_library;
pub mod lyrics;
pub mod migration;
pub mod mpris;
pub mod remote;
pub mod settings;
pub mod streaming;
pub mod tag_editor;

pub use error::{ServiceError, ServiceResult};
