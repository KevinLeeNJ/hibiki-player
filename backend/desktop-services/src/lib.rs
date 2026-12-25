pub mod autodiscover;
pub mod cover_cache;
pub mod credentials;
pub mod custom_themes;
pub mod error;
pub mod furigana;
pub mod local_library;
pub mod lyrics;
pub mod mpris;
pub mod recommendation;
pub mod settings;
pub mod streaming;
pub mod text_fold;
pub mod user_source;

pub use error::{ServiceError, ServiceResult};
