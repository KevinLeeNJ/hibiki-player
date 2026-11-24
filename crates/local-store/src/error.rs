use std::fmt;

#[derive(Debug)]
pub enum StoreError {
    Database(rusqlite::Error),
    InvalidInput(&'static str),
    /// The database was written by a newer application version.
    NewerSchema(u32),
    Payload(serde_json::Error),
}

impl fmt::Display for StoreError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Database(error) => write!(formatter, "database error: {error}"),
            Self::InvalidInput(message) => write!(formatter, "invalid input: {message}"),
            Self::NewerSchema(version) => {
                write!(formatter, "unsupported database schema version {version}")
            }
            Self::Payload(error) => write!(formatter, "invalid stored payload: {error}"),
        }
    }
}

impl std::error::Error for StoreError {}

impl From<rusqlite::Error> for StoreError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Database(error)
    }
}

impl From<serde_json::Error> for StoreError {
    fn from(error: serde_json::Error) -> Self {
        Self::Payload(error)
    }
}
