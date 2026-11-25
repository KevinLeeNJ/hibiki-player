mod compatibility;
mod paced;

use crate::{decoder::DecoderStream, model::AudioError};
use paced::{PacedStream, Pacing, ACTIVE_PACING, PREFETCH_PACING};
use std::{
    io::{self, Read, Seek, SeekFrom},
    num::NonZeroUsize,
    time::Duration,
};
use stream_download::{
    http::{
        reqwest::{Client, Url},
        HttpStream, HttpStreamError,
    },
    source::SourceStream,
    storage::{
        adaptive::AdaptiveStorageProvider, memory::MemoryStorageProvider, temp::TempStorageProvider,
    },
    Settings, StreamDownload,
};
use symphonia::core::io::MediaSource;
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;

const MAX_CACHE_BYTES: u64 = 512 * 1024 * 1024;
const MEMORY_STORAGE_LIMIT_BYTES: usize = 64 * 1024 * 1024;
const UNKNOWN_LENGTH_BUFFER_BYTES: usize = 8 * 1024 * 1024;
const INITIAL_PREFETCH_BYTES: u64 = 1024 * 1024;
const BATCH_WRITE_BYTES: usize = 16 * 1024;
const PREFETCH_HEAD_BYTES: usize = 2 * 1024 * 1024;

const RESUME_RETRY_WINDOW: Duration = Duration::from_secs(15);
const RESUME_RETRY_INTERVAL: Duration = Duration::from_millis(500);
const RESUME_CONNECT_TIMEOUT: Duration = Duration::from_secs(4);

#[derive(Clone, Copy)]
pub(crate) enum MediaConnection {
    Initial,
    Recovering,
    Prefetch,
}

type Storage = AdaptiveStorageProvider<MemoryStorageProvider, TempStorageProvider>;
pub struct NetworkMedia {
    reader: StreamDownload<Storage>,
    cancellation: tokio::task::JoinHandle<()>,
}

impl NetworkMedia {
    pub async fn open(
        url: &str,
        cancel: CancellationToken,
        connection: MediaConnection,
    ) -> Result<Self, AudioError> {
        let url: Url = url
            .parse()
            .map_err(|_| AudioError("Invalid audio URL".into()))?;
        if !matches!(url.scheme(), "http" | "https") {
            return Err(AudioError("Only HTTP audio streams are permitted".into()));
        }
        let stream = connect(url, &cancel, connection).await?;
        let content_length = stream.content_length();
        if content_length.is_some_and(|size| size > MAX_CACHE_BYTES) {
            return Err(AudioError(
                "Audio stream exceeds the 512 MiB cache budget".into(),
            ));
        }
        let storage = storage_for(content_length);
        let settings = Settings::default()
            .prefetch_bytes(INITIAL_PREFETCH_BYTES)
            .batch_write_size(NonZeroUsize::new(BATCH_WRITE_BYTES).expect("nonzero"))
            .retry_timeout(Duration::from_secs(5))
            .on_progress(|_, state, cancel| {
                if state.current_position > MAX_CACHE_BYTES {
                    cancel.cancel();
                }
            });
        let paced = PacedStream::new(stream, pacing_for(connection));
        let reader = StreamDownload::from_stream(paced, storage, settings)
            .await
            .map_err(|_| AudioError("Unable to buffer audio stream".into()))?;
        let download_cancel = reader.cancellation_token();
        let cancellation = tokio::spawn(async move {
            cancel.cancelled().await;
            download_cancel.cancel();
        });
        Ok(Self {
            reader,
            cancellation,
        })
    }

    pub fn open_decoder(
        mut self,
        start: f64,
        cancel: &CancellationToken,
        prefetch: bool,
    ) -> Result<DecoderStream, AudioError> {
        let mut header = [0; 36];
        let format = match self.read_exact(&mut header) {
            Ok(()) => compatibility::Format::detect(&header),
            Err(error) if error.kind() == io::ErrorKind::UnexpectedEof => None,
            Err(error) => return Err(AudioError(format!("Audio stream probe failed: {error}"))),
        };
        self.seek(SeekFrom::Start(0))
            .map_err(|error| AudioError(format!("Audio stream rewind failed: {error}")))?;
        if let Some(format) = format {
            return DecoderStream::open(Box::new(format.convert(self, cancel)?), start);
        }
        if prefetch {
            prebuffer_head(&mut self, PREFETCH_HEAD_BYTES, cancel)?;
        }
        DecoderStream::open(Box::new(self), start)
    }
}

fn storage_for(content_length: Option<u64>) -> Storage {
    let limit = if content_length.is_some() {
        MEMORY_STORAGE_LIMIT_BYTES
    } else {
        UNKNOWN_LENGTH_BUFFER_BYTES
    };
    Storage::with_fixed_and_variable(
        MemoryStorageProvider,
        TempStorageProvider::new(),
        NonZeroUsize::new(limit).expect("nonzero"),
    )
}

fn pacing_for(connection: MediaConnection) -> Pacing {
    match connection {
        MediaConnection::Prefetch => PREFETCH_PACING,
        MediaConnection::Initial | MediaConnection::Recovering => ACTIVE_PACING,
    }
}

fn prebuffer_head(
    media: &mut (impl Read + Seek),
    limit: usize,
    cancel: &CancellationToken,
) -> Result<usize, AudioError> {
    let mut buffer = vec![0u8; 128 * 1024];
    let mut read_total = 0usize;
    while read_total < limit {
        if cancel.is_cancelled() {
            return Err(AudioError("Cancelled".into()));
        }
        let chunk = buffer.len().min(limit - read_total);
        match media.read(&mut buffer[..chunk]) {
            Ok(0) => break,
            Ok(count) => read_total += count,
            Err(error) => return Err(AudioError(format!("Prefetch read failed: {error}"))),
        }
    }
    media
        .seek(SeekFrom::Start(0))
        .map_err(|error| AudioError(format!("Prefetch rewind failed: {error}")))?;
    Ok(read_total)
}

async fn connect(
    url: Url,
    cancel: &CancellationToken,
    connection: MediaConnection,
) -> Result<HttpStream<Client>, AudioError> {
    let recovering = matches!(connection, MediaConnection::Recovering);
    let deadline = Instant::now() + RESUME_RETRY_WINDOW;
    loop {
        let timeout = if recovering {
            RESUME_CONNECT_TIMEOUT.min(deadline.saturating_duration_since(Instant::now()))
        } else {
            Duration::from_secs(20)
        };
        let request = async {
            if recovering {
                // A pooled connection may refer to a socket from before sleep.
                HttpStream::new(Client::new(), url.clone()).await
            } else {
                HttpStream::<Client>::create(url.clone()).await
            }
        };
        let result = tokio::select! {
            _ = cancel.cancelled() => return Err(AudioError("Cancelled".into())),
            result = tokio::time::timeout(timeout, request) => result,
        };
        let (error, retryable) = match result {
            Ok(Ok(stream)) => return Ok(stream),
            Ok(Err(HttpStreamError::FetchFailure(_))) => {
                (AudioError("Unable to open audio stream".into()), true)
            }
            Ok(Err(HttpStreamError::ResponseFailure(error))) => {
                let status = error.response().status();
                (
                    AudioError(format!("Audio server returned HTTP {}", status.as_u16())),
                    status.is_server_error() || status.as_u16() == 429,
                )
            }
            Err(_) => (AudioError("Audio connection timed out".into()), true),
        };
        let next_attempt = Instant::now() + RESUME_RETRY_INTERVAL;
        if !recovering || !retryable || next_attempt >= deadline {
            return Err(error);
        }
        tokio::select! {
            _ = cancel.cancelled() => return Err(AudioError("Cancelled".into())),
            _ = tokio::time::sleep_until(next_attempt) => {}
        }
    }
}

impl Read for NetworkMedia {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        self.reader.read(buffer)
    }
}
impl Seek for NetworkMedia {
    fn seek(&mut self, position: SeekFrom) -> io::Result<u64> {
        self.reader.seek(position)
    }
}
impl MediaSource for NetworkMedia {
    fn is_seekable(&self) -> bool {
        true
    }
    fn byte_len(&self) -> Option<u64> {
        self.reader.content_length()
    }
}
impl Drop for NetworkMedia {
    fn drop(&mut self) {
        self.cancellation.abort();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use stream_download::storage::{adaptive::AdaptiveStorageReader, StorageProvider};

    #[test]
    fn storage_prefers_memory_for_normal_tracks_and_temp_files_above_limit() {
        let (reader, _) = storage_for(Some(16 * 1024 * 1024))
            .into_reader_writer(Some(16 * 1024 * 1024))
            .unwrap();
        assert!(matches!(reader, AdaptiveStorageReader::Fixed(_)));

        let large = (MEMORY_STORAGE_LIMIT_BYTES as u64) + 1;
        let (reader, _) = storage_for(Some(large))
            .into_reader_writer(Some(large))
            .unwrap();
        assert!(matches!(reader, AdaptiveStorageReader::Variable(_)));

        let (reader, _) = storage_for(None).into_reader_writer(None).unwrap();
        assert!(matches!(reader, AdaptiveStorageReader::Bounded(_)));
    }

    #[test]
    fn prebuffer_head_stops_at_limit_and_rewinds() {
        let cancel = CancellationToken::new();
        let mut cursor = Cursor::new(vec![0x5Au8; 512 * 1024]);
        let read = prebuffer_head(&mut cursor, 200 * 1024, &cancel).unwrap();
        assert_eq!(read, 200 * 1024);
        assert_eq!(cursor.position(), 0);

        let mut short = Cursor::new(vec![0x5Au8; 32 * 1024]);
        let read = prebuffer_head(&mut short, 200 * 1024, &cancel).unwrap();
        assert_eq!(read, 32 * 1024);
        assert_eq!(short.position(), 0);

        cancel.cancel();
        assert!(prebuffer_head(&mut cursor, 200 * 1024, &cancel).is_err());
    }

    #[test]
    fn prefetch_uses_gentler_pacing_than_active_playback() {
        let active = pacing_for(MediaConnection::Initial);
        let recovering = pacing_for(MediaConnection::Recovering);
        let prefetch = pacing_for(MediaConnection::Prefetch);
        assert_eq!(active, recovering);
        assert!(prefetch.bytes_per_sec < active.bytes_per_sec);
        assert!(prefetch.burst_bytes <= active.burst_bytes);
    }
}
