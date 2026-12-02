mod compatibility;
mod range_media;
mod resilient;

use crate::{decoder::DecoderStream, model::AudioError};
use bytes::Bytes;
use futures_core::Stream;
use range_media::RangeMedia;
use resilient::ResilientSourceStream;
#[cfg(unix)]
use std::os::unix::fs::FileExt;
#[cfg(windows)]
use std::os::windows::fs::FileExt;
use std::{
    convert::Infallible,
    fs::File,
    io::{self, Read, Seek, SeekFrom, Write},
    num::NonZeroUsize,
    pin::Pin,
    sync::{
        atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering},
        Arc,
    },
    task::{Context, Poll},
    time::Duration,
};
use stream_download::{
    http::reqwest::{self, Client, Response, Url},
    source::SourceStream,
    storage::{adaptive::AdaptiveStorageProvider, memory::MemoryStorageProvider, StorageProvider},
    Settings, StreamDownload, StreamPhase,
};
use symphonia::core::io::MediaSource;
use tokio::{sync::Notify, time::Instant};
use tokio_util::sync::CancellationToken;

const MAX_CACHE_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MEMORY_STORAGE_LIMIT_BYTES: usize = 128 * 1024 * 1024;
const UNKNOWN_LENGTH_BUFFER_BYTES: usize = 8 * 1024 * 1024;
const INITIAL_PREFETCH_BYTES: u64 = 0;
const BATCH_WRITE_BYTES: usize = 16 * 1024;
const PREFETCH_HEAD_BYTES: usize = 2 * 1024 * 1024;
const MAX_CONSECUTIVE_RECONNECTS: usize = 8;

const INITIAL_RETRY_DELAYS: [Duration; 2] =
    [Duration::from_millis(300), Duration::from_millis(800)];
const RESUME_RETRY_WINDOW: Duration = Duration::from_secs(15);
const RESUME_RETRY_INTERVAL: Duration = Duration::from_millis(500);
const RESUME_CONNECT_TIMEOUT: Duration = Duration::from_secs(4);
const HTTP_CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const HTTP_READ_TIMEOUT: Duration = Duration::from_secs(30);
const STREAM_RETRY_TIMEOUT: Duration = Duration::from_secs(12);
const HTTP_TCP_KEEPALIVE: Duration = Duration::from_secs(30);

#[derive(Clone, Copy)]
pub(crate) enum MediaConnection {
    Initial,
    Recovering,
    Prefetch,
}

#[derive(Clone)]
pub(crate) struct HttpClient(Client);

impl HttpClient {
    pub fn new() -> Result<Self, AudioError> {
        Ok(Self(build_http_client(ignore_ssl_enabled())?))
    }
}

/// Coordinates active-track download priority so next-track prefetch waits until
/// the active track has finished downloading (or been released).
#[derive(Default)]
pub(crate) struct DownloadGate {
    ready: AtomicBool,
    notify: Notify,
}

impl DownloadGate {
    pub fn new_pending() -> Arc<Self> {
        Arc::new(Self {
            ready: AtomicBool::new(false),
            notify: Notify::new(),
        })
    }

    pub fn ready() -> Arc<Self> {
        Arc::new(Self {
            ready: AtomicBool::new(true),
            notify: Notify::new(),
        })
    }

    pub fn mark_ready(&self) {
        if !self.ready.swap(true, Ordering::AcqRel) {
            self.notify.notify_waiters();
        }
    }

    pub fn is_ready(&self) -> bool {
        self.ready.load(Ordering::Acquire)
    }

    pub async fn wait(&self, cancel: &CancellationToken) -> bool {
        loop {
            if self.is_ready() {
                return true;
            }
            if cancel.is_cancelled() {
                return false;
            }
            let notified = self.notify.notified();
            if self.is_ready() {
                return true;
            }
            tokio::select! {
                _ = cancel.cancelled() => return false,
                _ = notified => {}
            }
        }
    }
}

#[derive(Default)]
struct DeleteOnCloseTempStorage;

struct DeleteOnCloseHandle {
    file: Arc<File>,
    written_len: Arc<AtomicU64>,
    pos: u64,
}

impl DeleteOnCloseHandle {
    fn seek_pos(&mut self, position: SeekFrom) -> io::Result<u64> {
        let len = self.written_len.load(Ordering::Acquire);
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

    fn read_at_offset(&self, buf: &mut [u8], offset: u64) -> io::Result<usize> {
        #[cfg(windows)]
        {
            self.file.seek_read(buf, offset)
        }
        #[cfg(unix)]
        {
            self.file.read_at(buf, offset)
        }
    }

    fn write_at_offset(&self, buf: &[u8], offset: u64) -> io::Result<usize> {
        #[cfg(windows)]
        {
            self.file.seek_write(buf, offset)
        }
        #[cfg(unix)]
        {
            self.file.write_at(buf, offset)
        }
    }
}

impl Read for DeleteOnCloseHandle {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let count = self.read_at_offset(buf, self.pos)?;
        self.pos += count as u64;
        Ok(count)
    }
}

impl Write for DeleteOnCloseHandle {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let count = self.write_at_offset(buf, self.pos)?;
        self.pos += count as u64;
        self.written_len.fetch_max(self.pos, Ordering::Release);
        Ok(count)
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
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
        let file = Arc::new(tempfile::tempfile()?);
        let written_len = Arc::new(AtomicU64::new(0));
        Ok((
            DeleteOnCloseHandle {
                file: Arc::clone(&file),
                written_len: Arc::clone(&written_len),
                pos: 0,
            },
            DeleteOnCloseHandle {
                file,
                written_len,
                pos: 0,
            },
        ))
    }
}

type Storage = AdaptiveStorageProvider<MemoryStorageProvider, DeleteOnCloseTempStorage>;

enum MediaBackend {
    Range(RangeMedia),
    Streaming {
        reader: StreamDownload<Storage>,
        cancellation: tokio::task::JoinHandle<()>,
        download_gate: Option<Arc<DownloadGate>>,
        fully_buffered: Arc<AtomicBool>,
        seekable: bool,
    },
}

pub struct NetworkMedia {
    backend: MediaBackend,
}

impl NetworkMedia {
    pub async fn open(
        url: &str,
        cancel: CancellationToken,
        connection: MediaConnection,
        http_client: &HttpClient,
        download_gate: Option<Arc<DownloadGate>>,
    ) -> Result<Self, AudioError> {
        let url: Url = url
            .parse()
            .map_err(|_| AudioError("Invalid audio URL".into()))?;
        if !matches!(url.scheme(), "http" | "https") {
            return Err(AudioError("Only HTTP audio streams are permitted".into()));
        }
        let response = connect_response(&url, &cancel, connection, http_client).await?;
        let content_length = response.content_length();
        let accept_ranges_none = response
            .headers()
            .get("accept-ranges")
            .and_then(|value| value.to_str().ok())
            .is_some_and(|value| value.eq_ignore_ascii_case("none"));
        if let Some(len) = content_length {
            if len > MAX_CACHE_BYTES {
                return Err(AudioError(
                    "Audio stream exceeds the 2 GiB cache budget".into(),
                ));
            }
            if !accept_ranges_none {
                let range_media = RangeMedia::from_http_response(
                    http_client.0.clone(),
                    url,
                    response,
                    len,
                    cancel,
                    download_gate,
                )
                .map_err(|err| AudioError(format!("Unable to initialize audio buffer: {err}")))?;
                return Ok(Self {
                    backend: MediaBackend::Range(range_media),
                });
            }
        }
        let stream = ResponseSourceStream::new(http_client.0.clone(), url, response);
        Self::from_source_stream(stream, false, cancel, download_gate).await
    }

    async fn from_source_stream<S>(
        stream: S,
        seekable: bool,
        cancel: CancellationToken,
        download_gate: Option<Arc<DownloadGate>>,
    ) -> Result<Self, AudioError>
    where
        S: SourceStream<Error: std::fmt::Debug + Send>,
    {
        let content_length = stream.content_length();
        if content_length.is_some_and(|size| size > MAX_CACHE_BYTES) {
            return Err(AudioError(
                "Audio stream exceeds the 2 GiB cache budget".into(),
            ));
        }
        let storage = storage_for(content_length);
        let reconnects = Arc::new(AtomicUsize::new(0));
        let last_position = Arc::new(AtomicU64::new(0));
        let fully_buffered = Arc::new(AtomicBool::new(false));
        let reconnects_progress = Arc::clone(&reconnects);
        let last_position_progress = Arc::clone(&last_position);
        let reconnects_retry = Arc::clone(&reconnects);
        let buffered_progress = Arc::clone(&fully_buffered);
        let gate_progress = download_gate.clone();
        let settings = Settings::default()
            .prefetch_bytes(INITIAL_PREFETCH_BYTES)
            .batch_write_size(NonZeroUsize::new(BATCH_WRITE_BYTES).expect("nonzero"))
            .retry_timeout(STREAM_RETRY_TIMEOUT)
            .on_progress(move |_, state, cancel| {
                let prev = last_position_progress.swap(state.current_position, Ordering::Relaxed);
                if state.current_position != prev {
                    reconnects_progress.store(0, Ordering::Relaxed);
                }
                if state.phase == StreamPhase::Complete {
                    buffered_progress.store(true, Ordering::Release);
                    if let Some(gate) = &gate_progress {
                        gate.mark_ready();
                    }
                } else if content_length.is_none()
                    && state.current_position >= UNKNOWN_LENGTH_BUFFER_BYTES as u64
                {
                    if let Some(gate) = &gate_progress {
                        gate.mark_ready();
                    }
                }
                if content_length.is_some() && state.current_position > MAX_CACHE_BYTES {
                    cancel.cancel();
                }
            })
            .on_reconnect(move |_, cancel| {
                if reconnects_retry.fetch_add(1, Ordering::Relaxed) >= MAX_CONSECUTIVE_RECONNECTS {
                    cancel.cancel();
                }
            });
        let reader = StreamDownload::from_stream(
            ResilientSourceStream::new(stream, seekable),
            storage,
            settings,
        )
        .await
        .map_err(|_| AudioError("Unable to buffer audio stream".into()))?;
        let download_cancel = reader.cancellation_token();
        let gate_cancel = download_gate.clone();
        let cancellation = tokio::spawn(async move {
            cancel.cancelled().await;
            download_cancel.cancel();
            if let Some(gate) = gate_cancel {
                gate.mark_ready();
            }
        });
        Ok(Self {
            backend: MediaBackend::Streaming {
                reader,
                cancellation,
                download_gate,
                fully_buffered,
                seekable,
            },
        })
    }

    pub fn fully_buffered_flag(&self) -> Arc<AtomicBool> {
        match &self.backend {
            MediaBackend::Range(range) => range.fully_buffered_flag(),
            MediaBackend::Streaming { fully_buffered, .. } => Arc::clone(fully_buffered),
        }
    }

    pub(super) fn cancellation_token(&self) -> CancellationToken {
        match &self.backend {
            MediaBackend::Range(range) => range.cancellation_token(),
            MediaBackend::Streaming { reader, .. } => reader.cancellation_token(),
        }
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
        .user_agent("Hibiki/0.1.0")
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

struct ResponseSourceStream {
    client: Client,
    url: Url,
    content_length: Option<u64>,
    stream: Pin<Box<dyn Stream<Item = Result<Bytes, reqwest::Error>> + Send + Sync>>,
}

impl ResponseSourceStream {
    fn new(client: Client, url: Url, response: Response) -> Self {
        let content_length = response.content_length();
        Self {
            client,
            url,
            content_length,
            stream: Box::pin(response.bytes_stream()),
        }
    }
}

impl Stream for ResponseSourceStream {
    type Item = Result<Bytes, reqwest::Error>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        self.stream.as_mut().poll_next(cx)
    }
}

impl SourceStream for ResponseSourceStream {
    type Params = ();
    type StreamCreationError = Infallible;

    async fn create(_params: Self::Params) -> Result<Self, Self::StreamCreationError> {
        unreachable!("ResponseSourceStream is created from an existing HTTP response")
    }

    fn content_length(&self) -> Option<u64> {
        self.content_length
    }

    async fn seek_range(&mut self, _start: u64, _end: Option<u64>) -> io::Result<()> {
        Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "Seeking unsupported on non-range audio stream",
        ))
    }

    async fn reconnect(&mut self, _current_position: u64) -> io::Result<()> {
        let response = self
            .client
            .get(self.url.clone())
            .send()
            .await
            .and_then(Response::error_for_status)
            .map_err(|error| io::Error::other(error.to_string()))?;
        self.stream = Box::pin(response.bytes_stream());
        Ok(())
    }

    fn supports_seek(&self) -> bool {
        false
    }
}

async fn connect_response(
    url: &Url,
    cancel: &CancellationToken,
    connection: MediaConnection,
    http_client: &HttpClient,
) -> Result<Response, AudioError> {
    let recovering = matches!(connection, MediaConnection::Recovering);
    let deadline = Instant::now() + RESUME_RETRY_WINDOW;
    let mut attempt = 0usize;
    loop {
        let timeout = if recovering {
            RESUME_CONNECT_TIMEOUT.min(deadline.saturating_duration_since(Instant::now()))
        } else {
            Duration::from_secs(20)
        };
        let request = http_client.0.get(url.clone()).send();
        let result = tokio::select! {
            _ = cancel.cancelled() => return Err(AudioError("Cancelled".into())),
            result = tokio::time::timeout(timeout, request) => result,
        };
        let (error, retryable) = match result {
            Ok(Ok(response)) => {
                let status = response.status();
                if status.is_success() {
                    return Ok(response);
                }
                (
                    AudioError(format!("Audio server returned HTTP {}", status.as_u16())),
                    status.is_server_error() || status.as_u16() == 429,
                )
            }
            Ok(Err(err)) => (AudioError(classify_fetch_failure(&err)), true),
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
        match &mut self.backend {
            MediaBackend::Range(range) => range.read(buffer),
            MediaBackend::Streaming { reader, .. } => reader.read(buffer),
        }
    }
}
impl Seek for NetworkMedia {
    fn seek(&mut self, position: SeekFrom) -> io::Result<u64> {
        match &mut self.backend {
            MediaBackend::Range(range) => range.seek(position),
            MediaBackend::Streaming { reader, .. } => reader.seek(position),
        }
    }
}
impl MediaSource for NetworkMedia {
    fn is_seekable(&self) -> bool {
        match &self.backend {
            MediaBackend::Range(range) => range.is_seekable(),
            MediaBackend::Streaming { seekable, .. } => *seekable,
        }
    }
    fn byte_len(&self) -> Option<u64> {
        match &self.backend {
            MediaBackend::Range(range) => range.byte_len(),
            MediaBackend::Streaming { reader, .. } => reader.content_length(),
        }
    }
}
impl Drop for NetworkMedia {
    fn drop(&mut self) {
        if let MediaBackend::Streaming {
            cancellation,
            download_gate,
            ..
        } = &mut self.backend
        {
            cancellation.abort();
            if let Some(gate) = download_gate {
                gate.mark_ready();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use stream_download::storage::{adaptive::AdaptiveStorageReader, StorageProvider};

    struct MockRangeStream {
        payload: Arc<Vec<u8>>,
        cursor: usize,
        end: usize,
        initial_stall_at: Option<usize>,
        in_initial_pass: bool,
        fail_first_range_requests: usize,
        range_attempts: usize,
        reject_bounded_ranges: bool,
        seekable: bool,
        bytes_served: Arc<AtomicUsize>,
        bytes_served_before_seek: Arc<AtomicUsize>,
        last_seek_start: Arc<AtomicU64>,
    }

    impl MockRangeStream {
        fn new(
            payload: Arc<Vec<u8>>,
            initial_stall_at: Option<usize>,
            fail_first_range_requests: usize,
            reject_bounded_ranges: bool,
        ) -> Self {
            let len = payload.len();
            Self {
                payload,
                cursor: 0,
                end: len,
                initial_stall_at,
                in_initial_pass: true,
                fail_first_range_requests,
                range_attempts: 0,
                reject_bounded_ranges,
                seekable: true,
                bytes_served: Arc::new(AtomicUsize::new(0)),
                bytes_served_before_seek: Arc::new(AtomicUsize::new(0)),
                last_seek_start: Arc::new(AtomicU64::new(0)),
            }
        }
    }

    impl Stream for MockRangeStream {
        type Item = Result<Bytes, io::Error>;

        fn poll_next(mut self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
            let limit = if self.in_initial_pass {
                self.initial_stall_at
                    .map_or(self.end, |stall| stall.min(self.end))
            } else {
                self.end
            };
            if self.cursor >= limit {
                return if self.in_initial_pass
                    && self
                        .initial_stall_at
                        .is_some_and(|stall| self.cursor >= stall && stall < self.end)
                {
                    Poll::Pending
                } else {
                    Poll::Ready(None)
                };
            }
            let next_cursor = (self.cursor + 32 * 1024).min(limit);
            let chunk = Bytes::copy_from_slice(&self.payload[self.cursor..next_cursor]);
            self.bytes_served.fetch_add(chunk.len(), Ordering::Relaxed);
            self.cursor = next_cursor;
            Poll::Ready(Some(Ok(chunk)))
        }
    }

    impl SourceStream for MockRangeStream {
        type Params = ();
        type StreamCreationError = Infallible;

        async fn create(_params: Self::Params) -> Result<Self, Self::StreamCreationError> {
            unreachable!("test constructs MockRangeStream directly")
        }

        fn content_length(&self) -> Option<u64> {
            Some(self.payload.len() as u64)
        }

        fn supports_seek(&self) -> bool {
            self.seekable
        }

        async fn seek_range(&mut self, start: u64, end: Option<u64>) -> io::Result<()> {
            if self.range_attempts == 0 {
                self.bytes_served_before_seek
                    .store(self.bytes_served.load(Ordering::Relaxed), Ordering::Relaxed);
            }
            self.range_attempts += 1;
            if self.range_attempts <= self.fail_first_range_requests {
                return Err(io::Error::other("injected transient 503"));
            }
            if self.reject_bounded_ranges && end.is_some() {
                return Err(io::Error::other("injected bounded 416"));
            }
            self.last_seek_start.store(start, Ordering::Relaxed);
            self.in_initial_pass = false;
            self.cursor = (start as usize).min(self.payload.len());
            self.end = end.map_or(self.payload.len(), |e| (e as usize).min(self.payload.len()));
            Ok(())
        }

        async fn reconnect(&mut self, current_position: u64) -> io::Result<()> {
            self.seek_range(current_position, None).await
        }
    }

    #[test]
    fn storage_prefers_memory_for_normal_tracks_and_temp_files_above_limit() {
        let (reader, _) = storage_for(Some(80 * 1024 * 1024))
            .into_reader_writer(Some(80 * 1024 * 1024))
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
    fn delete_on_close_temp_storage_supports_lock_free_concurrent_read_write_seek() {
        let (mut reader, mut writer) = DeleteOnCloseTempStorage
            .into_reader_writer(Some(100))
            .unwrap();
        writer.write_all(b"hello world").unwrap();
        writer.flush().unwrap();

        let mut buf = [0u8; 5];
        reader.read_exact(&mut buf).unwrap();
        assert_eq!(&buf, b"hello");

        assert_eq!(reader.seek(SeekFrom::End(-5)).unwrap(), 6);
        reader.read_exact(&mut buf).unwrap();
        assert_eq!(&buf, b"world");
    }

    #[tokio::test]
    async fn download_gate_blocks_prefetch_until_active_completes_or_cancels() {
        let gate = DownloadGate::new_pending();
        let cancel = CancellationToken::new();
        let gate_wait = Arc::clone(&gate);
        let cancel_wait = cancel.clone();
        let waiter = tokio::spawn(async move { gate_wait.wait(&cancel_wait).await });
        tokio::task::yield_now().await;
        assert!(!waiter.is_finished());
        gate.mark_ready();
        assert!(waiter.await.unwrap());

        let pending = DownloadGate::new_pending();
        let cancel2 = CancellationToken::new();
        let pending_wait = Arc::clone(&pending);
        let cancel2_wait = cancel2.clone();
        let waiter2 = tokio::spawn(async move { pending_wait.wait(&cancel2_wait).await });
        cancel2.cancel();
        assert!(!waiter2.await.unwrap());
    }

    #[test]
    fn sanitize_error_redacts_stream_urls_and_builds_http_client() {
        let cleaned =
            sanitize_error("error sending HTTP range request to https://user:pw@host/rest?t=abc");
        assert!(!cleaned.contains("t=abc"));
        assert!(cleaned.contains("[redacted URL]"));
        assert!(HttpClient::new().is_ok());
        assert!(build_http_client(false).is_ok());
        assert!(build_http_client(true).is_ok());
    }

    #[tokio::test]
    async fn network_media_survives_transient_range_failures_on_seek() {
        let payload: Vec<u8> = (0..(1024 * 1024)).map(|i| (i % 251) as u8).collect();
        let payload = Arc::new(payload);
        let stream = MockRangeStream::new(Arc::clone(&payload), Some(300 * 1024), 2, false);

        let cancel = CancellationToken::new();
        let mut media = NetworkMedia::from_source_stream(stream, true, cancel.clone(), None)
            .await
            .expect("open media");

        tokio::task::spawn_blocking(move || {
            let mut head = vec![0u8; 80 * 1024];
            media.read_exact(&mut head).expect("read head");
            assert_eq!(&head[..], &payload[..80 * 1024]);

            // Seek forward past initial downloaded prefix, forcing range requests that fail twice first.
            let forward_offset = 768 * 1024;
            assert_eq!(
                media
                    .seek(SeekFrom::Start(forward_offset as u64))
                    .expect("forward seek"),
                forward_offset as u64
            );
            let mut mid = [0u8; 4096];
            media
                .read_exact(&mut mid)
                .expect("read after transient range failure");
            assert_eq!(&mid[..], &payload[forward_offset..forward_offset + 4096]);

            // Seek backward into cached region and verify integrity.
            assert_eq!(media.seek(SeekFrom::Start(64 * 1024)).unwrap(), 64 * 1024);
            let mut early = [0u8; 2048];
            media.read_exact(&mut early).expect("backward read");
            assert_eq!(&early[..], &payload[64 * 1024..64 * 1024 + 2048]);
        })
        .await
        .unwrap();

        cancel.cancel();
    }

    #[tokio::test]
    async fn resilient_stream_falls_back_to_open_ended_range_when_bounded_range_rejected() {
        let payload: Vec<u8> = (0..(1024 * 1024)).map(|i| ((i * 7) % 251) as u8).collect();
        let payload = Arc::new(payload);
        let stream = MockRangeStream::new(Arc::clone(&payload), Some(300 * 1024), 0, true);
        let mut resilient = ResilientSourceStream::new(stream, true);

        resilient
            .seek_range(600 * 1024, Some(640 * 1024))
            .await
            .expect("open-ended range fallback succeeds");

        let first = std::future::poll_fn(|cx| Pin::new(&mut resilient).poll_next(cx))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(
            &first[..first.len().min(1024)],
            &payload[600 * 1024..600 * 1024 + first.len().min(1024)]
        );
    }

    #[tokio::test]
    async fn delete_on_close_temp_storage_handles_stream_download_seeks() {
        let payload: Vec<u8> = (0..(1024 * 1024)).map(|i| ((i * 13) % 251) as u8).collect();
        let payload = Arc::new(payload);
        let stream = MockRangeStream::new(Arc::clone(&payload), Some(300 * 1024), 0, false);
        let resilient = ResilientSourceStream::new(stream, true);
        let mut reader = StreamDownload::from_stream(
            resilient,
            DeleteOnCloseTempStorage,
            Settings::default()
                .prefetch_bytes(INITIAL_PREFETCH_BYTES)
                .batch_write_size(NonZeroUsize::new(BATCH_WRITE_BYTES).unwrap()),
        )
        .await
        .expect("stream download with temp storage");

        tokio::task::spawn_blocking(move || {
            // Read an initial prefix covering the later backward-seek offset before jumping
            // ahead, so 128 KiB is already recorded in `Downloaded` and cannot hit
            // `stream-download`'s forward-write position check during a concurrent backward seek.
            let mut prefix = vec![0u8; 160 * 1024];
            reader.read_exact(&mut prefix).unwrap();
            assert_eq!(&prefix[..], &payload[..160 * 1024]);

            let mut buf = [0u8; 4096];
            reader.seek(SeekFrom::Start(820 * 1024)).unwrap();
            reader.read_exact(&mut buf).unwrap();
            assert_eq!(&buf[..], &payload[820 * 1024..820 * 1024 + 4096]);

            reader.seek(SeekFrom::Start(128 * 1024)).unwrap();
            reader.read_exact(&mut buf).unwrap();
            assert_eq!(&buf[..], &payload[128 * 1024..128 * 1024 + 4096]);
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn seeking_undownloaded_long_track_streams_directly_from_target_offset() {
        let payload: Vec<u8> = (0..(4 * 1024 * 1024))
            .map(|i| ((i * 17) % 251) as u8)
            .collect();
        let payload = Arc::new(payload);
        let stream = MockRangeStream::new(Arc::clone(&payload), Some(64 * 1024), 0, false);
        let bytes_served = Arc::clone(&stream.bytes_served);
        let bytes_served_before_seek = Arc::clone(&stream.bytes_served_before_seek);
        let last_seek_start = Arc::clone(&stream.last_seek_start);

        let cancel = CancellationToken::new();
        let mut media = NetworkMedia::from_source_stream(stream, true, cancel.clone(), None)
            .await
            .expect("open media");

        let cancel_on_read = cancel.clone();
        tokio::task::spawn_blocking(move || {
            let target_offset = 3 * 1024 * 1024;
            assert_eq!(
                media
                    .seek(SeekFrom::Start(target_offset as u64))
                    .expect("direct seek to 3 MiB"),
                target_offset as u64
            );
            let mut buf = [0u8; 4096];
            media.read_exact(&mut buf).expect("read from 3 MiB");
            cancel_on_read.cancel();
            assert_eq!(&buf[..], &payload[target_offset..target_offset + 4096]);
        })
        .await
        .unwrap();

        assert_eq!(last_seek_start.load(Ordering::Relaxed), 3 * 1024 * 1024);
        assert!(bytes_served_before_seek.load(Ordering::Relaxed) <= 64 * 1024);
        assert!(bytes_served.load(Ordering::Relaxed) < 2 * 1024 * 1024);
    }
}
