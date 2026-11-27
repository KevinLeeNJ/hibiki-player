mod compatibility;
mod paced;

use crate::{decoder::DecoderStream, model::AudioError};
use paced::{PacedStream, Pacing, ACTIVE_PACING, PREFETCH_PACING};
use std::{
    fs::File,
    io::{self, Read, Seek, SeekFrom, Write},
    num::NonZeroUsize,
    sync::{
        atomic::{AtomicU64, AtomicUsize, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use stream_download::{
    http::{
        reqwest::{Client, Url},
        HttpStream, HttpStreamError,
    },
    source::SourceStream,
    storage::{adaptive::AdaptiveStorageProvider, memory::MemoryStorageProvider, StorageProvider},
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
const MAX_CONSECUTIVE_RECONNECTS: usize = 5;

const INITIAL_RETRY_DELAYS: [Duration; 2] =
    [Duration::from_millis(300), Duration::from_millis(800)];
const RESUME_RETRY_WINDOW: Duration = Duration::from_secs(15);
const RESUME_RETRY_INTERVAL: Duration = Duration::from_millis(500);
const RESUME_CONNECT_TIMEOUT: Duration = Duration::from_secs(4);
const HTTP_CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const HTTP_READ_TIMEOUT: Duration = Duration::from_secs(20);
const HTTP_TCP_KEEPALIVE: Duration = Duration::from_secs(30);

#[derive(Clone, Copy)]
pub(crate) enum MediaConnection {
    Initial,
    Recovering,
    Prefetch,
}

#[derive(Default)]
struct DeleteOnCloseTempStorage;

struct DeleteOnCloseHandle {
    file: Arc<Mutex<File>>,
    pos: u64,
}

impl DeleteOnCloseHandle {
    fn seek_pos(&mut self, position: SeekFrom) -> io::Result<u64> {
        let len = {
            let file = self
                .file
                .lock()
                .map_err(|_| io::Error::other("Temp storage lock poisoned"))?;
            file.metadata()?.len()
        };
        let next: i128 = match position {
            SeekFrom::Start(offset) => i128::from(offset),
            SeekFrom::Current(delta) => i128::from(self.pos) + i128::from(delta),
            SeekFrom::End(delta) => i128::from(len) + i128::from(delta),
        };
        if next < 0 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Cannot seek before start of temp storage",
            ));
        }
        self.pos = u64::try_from(next)
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "Seek position overflow"))?;
        Ok(self.pos)
    }
}

impl Read for DeleteOnCloseHandle {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let mut file = self
            .file
            .lock()
            .map_err(|_| io::Error::other("Temp storage lock poisoned"))?;
        file.seek(SeekFrom::Start(self.pos))?;
        let count = file.read(buf)?;
        self.pos += count as u64;
        Ok(count)
    }
}

impl Write for DeleteOnCloseHandle {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let mut file = self
            .file
            .lock()
            .map_err(|_| io::Error::other("Temp storage lock poisoned"))?;
        file.seek(SeekFrom::Start(self.pos))?;
        let count = file.write(buf)?;
        self.pos += count as u64;
        Ok(count)
    }

    fn flush(&mut self) -> io::Result<()> {
        let mut file = self
            .file
            .lock()
            .map_err(|_| io::Error::other("Temp storage lock poisoned"))?;
        file.flush()
    }
}

impl Seek for DeleteOnCloseHandle {
    fn seek(&mut self, position: SeekFrom) -> io::Result<u64> {
        self.seek_pos(position)
    }
}

impl StorageProvider for DeleteOnCloseTempStorage {
    type Reader = DeleteOnCloseHandle;
    type Writer = DeleteOnCloseHandle;

    fn into_reader_writer(
        self,
        _content_length: Option<u64>,
    ) -> io::Result<(Self::Reader, Self::Writer)> {
        let file = Arc::new(Mutex::new(tempfile::tempfile()?));
        Ok((
            DeleteOnCloseHandle {
                file: Arc::clone(&file),
                pos: 0,
            },
            DeleteOnCloseHandle { file, pos: 0 },
        ))
    }
}

type Storage = AdaptiveStorageProvider<MemoryStorageProvider, DeleteOnCloseTempStorage>;
pub struct NetworkMedia {
    reader: StreamDownload<Storage>,
    cancellation: tokio::task::JoinHandle<()>,
    seekable: bool,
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
        let seekable = content_length.is_some()
            && stream
                .header("accept-ranges")
                .is_none_or(|value| !value.eq_ignore_ascii_case("none"));
        if content_length.is_some_and(|size| size > MAX_CACHE_BYTES) {
            return Err(AudioError(
                "Audio stream exceeds the 512 MiB cache budget".into(),
            ));
        }
        let storage = storage_for(content_length);
        let reconnects = Arc::new(AtomicUsize::new(0));
        let last_position = Arc::new(AtomicU64::new(0));
        let reconnects_progress = Arc::clone(&reconnects);
        let last_position_progress = Arc::clone(&last_position);
        let reconnects_retry = Arc::clone(&reconnects);
        let settings = Settings::default()
            .prefetch_bytes(INITIAL_PREFETCH_BYTES)
            .batch_write_size(NonZeroUsize::new(BATCH_WRITE_BYTES).expect("nonzero"))
            .retry_timeout(Duration::from_secs(5))
            .on_progress(move |_, state, cancel| {
                let prev = last_position_progress.swap(state.current_position, Ordering::Relaxed);
                if state.current_position > prev {
                    reconnects_progress.store(0, Ordering::Relaxed);
                }
                if state.current_position > MAX_CACHE_BYTES {
                    cancel.cancel();
                }
            })
            .on_reconnect(move |_, cancel| {
                if reconnects_retry.fetch_add(1, Ordering::Relaxed) >= MAX_CONSECUTIVE_RECONNECTS {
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
            seekable,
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
            Err(error) => {
                return Err(AudioError(sanitize_error(&format!(
                    "Audio stream probe failed: {error}"
                ))))
            }
        };
        self.seek(SeekFrom::Start(0)).map_err(|error| {
            AudioError(sanitize_error(&format!(
                "Audio stream rewind failed: {error}"
            )))
        })?;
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
        DeleteOnCloseTempStorage,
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
            Err(error) => {
                return Err(AudioError(sanitize_error(&format!(
                    "Prefetch read failed: {error}"
                ))))
            }
        }
    }
    media
        .seek(SeekFrom::Start(0))
        .map_err(|error| AudioError(sanitize_error(&format!("Prefetch rewind failed: {error}"))))?;
    Ok(read_total)
}

fn build_http_client(ignore_ssl: bool) -> Result<Client, AudioError> {
    Client::builder()
        .connect_timeout(HTTP_CONNECT_TIMEOUT)
        .read_timeout(HTTP_READ_TIMEOUT)
        .tcp_keepalive(HTTP_TCP_KEEPALIVE)
        .user_agent("Feishin-lite/0.1.0")
        .danger_accept_invalid_certs(ignore_ssl)
        .build()
        .map_err(|error| AudioError(format!("Unable to configure HTTP client: {error}")))
}

fn ignore_ssl_enabled() -> bool {
    std::env::var("FEISHIN_IGNORE_SSL").is_ok_and(|value| value == "1")
}

fn classify_fetch_failure(error: &(impl std::fmt::Display + ?Sized)) -> String {
    let detail = error.to_string();
    let lower = detail.to_ascii_lowercase();
    if lower.contains("certificate") || lower.contains("tls") || lower.contains("ssl") {
        "Audio TLS handshake failed (check server certificate or Ignore SSL setting)".into()
    } else if lower.contains("timed out") || lower.contains("timeout") {
        "Audio connection timed out".into()
    } else if lower.contains("dns") || lower.contains("resolve") {
        "Unable to resolve audio server host".into()
    } else {
        "Unable to open audio stream".into()
    }
}

fn sanitize_error(raw: &str) -> String {
    let mut sanitized = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(idx) = rest.find("http://").or_else(|| rest.find("https://")) {
        sanitized.push_str(&rest[..idx]);
        sanitized.push_str("[redacted URL]");
        let after = &rest[idx..];
        let end = after
            .find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>'))
            .unwrap_or(after.len());
        rest = &after[end..];
    }
    sanitized.push_str(rest);
    sanitized
}

async fn connect(
    url: Url,
    cancel: &CancellationToken,
    connection: MediaConnection,
) -> Result<HttpStream<Client>, AudioError> {
    let recovering = matches!(connection, MediaConnection::Recovering);
    let deadline = Instant::now() + RESUME_RETRY_WINDOW;
    let ignore_ssl = ignore_ssl_enabled();
    let mut attempt = 0usize;
    loop {
        let timeout = if recovering {
            RESUME_CONNECT_TIMEOUT.min(deadline.saturating_duration_since(Instant::now()))
        } else {
            Duration::from_secs(20)
        };
        let client = build_http_client(ignore_ssl)?;
        let request = HttpStream::new(client, url.clone());
        let result = tokio::select! {
            _ = cancel.cancelled() => return Err(AudioError("Cancelled".into())),
            result = tokio::time::timeout(timeout, request) => result,
        };
        let (error, retryable) = match result {
            Ok(Ok(stream)) => return Ok(stream),
            Ok(Err(HttpStreamError::FetchFailure(err))) => {
                (AudioError(classify_fetch_failure(&err)), true)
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
        if !retryable {
            return Err(error);
        }
        let next_attempt = if recovering {
            let next = Instant::now() + RESUME_RETRY_INTERVAL;
            if next >= deadline {
                return Err(error);
            }
            next
        } else if let Some(&delay) = INITIAL_RETRY_DELAYS.get(attempt) {
            attempt += 1;
            Instant::now() + delay
        } else {
            return Err(error);
        };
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
        self.seekable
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

    #[test]
    fn delete_on_close_temp_storage_supports_independent_read_write_seek() {
        let (mut reader, mut writer) = DeleteOnCloseTempStorage
            .into_reader_writer(Some(100))
            .unwrap();
        writer.write_all(b"hello world").unwrap();
        writer.flush().unwrap();

        let mut buf = [0u8; 5];
        reader.read_exact(&mut buf).unwrap();
        assert_eq!(&buf, b"hello");

        reader.seek(SeekFrom::Start(6)).unwrap();
        reader.read_exact(&mut buf).unwrap();
        assert_eq!(&buf, b"world");
    }

    #[test]
    fn sanitize_error_redacts_stream_urls_and_builds_http_client() {
        let cleaned =
            sanitize_error("error sending HTTP range request to https://user:pw@host/rest?t=abc");
        assert!(!cleaned.contains("t=abc"));
        assert!(cleaned.contains("[redacted URL]"));
        assert!(build_http_client(false).is_ok());
        assert!(build_http_client(true).is_ok());
    }
}
