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
    collections::HashSet,
    convert::Infallible,
    fs::File,
    io::{self, Read, Seek, SeekFrom, Write},
    net::IpAddr,
    num::NonZeroUsize,
    pin::Pin,
    sync::{
        atomic::{AtomicBool, AtomicI8, AtomicU64, AtomicUsize, Ordering},
        Arc, RwLock,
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
use symphonia::core::{io::MediaSource, probe::Hint};
use tokio::{sync::Notify, time::Instant};
use tokio_util::sync::CancellationToken;

const MAX_CACHE_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MEMORY_STORAGE_LIMIT_BYTES: usize = 128 * 1024 * 1024;
const UNKNOWN_LENGTH_BUFFER_BYTES: usize = 8 * 1024 * 1024;
const INITIAL_PREFETCH_BYTES: u64 = 0;
const BATCH_WRITE_BYTES: usize = 16 * 1024;
const PREFETCH_HEAD_BYTES: usize = 2 * 1024 * 1024;
const MAX_CONSECUTIVE_RECONNECTS: usize = 8;
const MAX_ERROR_BODY_BYTES: usize = 4 * 1024;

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

static IGNORE_SSL_OVERRIDE: AtomicI8 = AtomicI8::new(-1);
static PROXY_OVERRIDE: std::sync::OnceLock<RwLock<(bool, Option<String>)>> =
    std::sync::OnceLock::new();

fn proxy_slot() -> &'static RwLock<(bool, Option<String>)> {
    PROXY_OVERRIDE.get_or_init(|| RwLock::new((false, None)))
}

pub fn set_ignore_ssl(enabled: bool) {
    IGNORE_SSL_OVERRIDE.store(if enabled { 1 } else { 0 }, Ordering::Release);
}

pub fn set_proxy_config(enabled: bool, url: Option<String>) {
    let cleaned = url.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    if let Ok(mut guard) = proxy_slot().write() {
        *guard = (enabled, cleaned);
    }
}

fn current_proxy_config() -> (bool, Option<String>) {
    proxy_slot()
        .read()
        .map(|g| g.clone())
        .unwrap_or((false, None))
}

#[derive(Clone)]
pub(crate) struct HttpClient {
    proxy_enabled: bool,
    proxied: Client,
    direct: Client,
    direct_origins: Arc<RwLock<HashSet<String>>>,
}

const BILIBILI_REFERER: &str = "https://www.bilibili.com/";
const BILIBILI_ORIGIN: &str = "https://www.bilibili.com";
const BILIBILI_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

pub(super) fn is_bilibili_cdn_host(host: &str) -> bool {
    const SUFFIXES: [&str; 5] = [
        "bilivideo.com",
        "bilivideo.cn",
        "bilibili.com",
        "acgvideo.com",
        "hdslb.com",
    ];
    let lower = host.to_ascii_lowercase();
    SUFFIXES
        .iter()
        .any(|suffix| lower == *suffix || lower.ends_with(&format!(".{suffix}")))
}

pub(super) fn apply_host_headers(
    req: reqwest::RequestBuilder,
    url: &Url,
) -> reqwest::RequestBuilder {
    let Some(host) = url.host_str().map(str::to_ascii_lowercase) else {
        return req;
    };
    if is_bilibili_cdn_host(&host) {
        return req
            .header("Referer", BILIBILI_REFERER)
            .header("Origin", BILIBILI_ORIGIN)
            .header("User-Agent", BILIBILI_UA);
    }
    const REFERERS: [(&str, &str); 4] = [
        ("music.126.net", "https://music.163.com/"),
        ("qqmusic.qq.com", "https://y.qq.com/"),
        ("y.qq.com", "https://y.qq.com/"),
        ("kugou.com", "https://www.kugou.com/"),
    ];
    if let Some((_, referer)) = REFERERS
        .iter()
        .find(|(suffix, _)| host == *suffix || host.ends_with(&format!(".{suffix}")))
    {
        return req
            .header("Referer", *referer)
            .header("User-Agent", BILIBILI_UA);
    }
    req
}

impl HttpClient {
    pub fn new() -> Result<Self, AudioError> {
        let ignore_ssl = ignore_ssl_enabled();
        let (proxy_enabled, proxy_url) = current_proxy_config();
        let direct = build_http_client(ignore_ssl, true, None)?;
        let proxied = if proxy_enabled {
            build_http_client(ignore_ssl, false, proxy_url.as_deref())?
        } else {
            direct.clone()
        };
        Ok(Self {
            proxy_enabled,
            proxied,
            direct,
            direct_origins: Arc::new(RwLock::new(HashSet::new())),
        })
    }

    fn prefers_direct(&self, url: &Url) -> bool {
        if !self.proxy_enabled || should_bypass_proxy(url) {
            return true;
        }
        let origin = url.origin().ascii_serialization();
        self.direct_origins
            .read()
            .is_ok_and(|set| set.contains(&origin))
    }

    fn remember_direct(&self, url: &Url) {
        let origin = url.origin().ascii_serialization();
        if let Ok(mut set) = self.direct_origins.write() {
            set.insert(origin);
        }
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
    LocalFile {
        file: File,
        path: std::path::PathBuf,
        len: u64,
        fully_buffered: Arc<AtomicBool>,
        cancel: CancellationToken,
    },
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
    hint: Hint,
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
        if url.scheme() == "file" {
            return Self::open_local_file(&url, cancel, download_gate);
        }
        if !matches!(url.scheme(), "http" | "https") {
            return Err(AudioError(
                "Only HTTP and file audio sources are permitted".into(),
            ));
        }
        let (mut response, active_client) =
            connect_response(&url, &cancel, connection, http_client).await?;
        let content_type = response_content_type(&response);
        if let Some(mime) = content_type.as_deref() {
            if is_non_audio_mime(mime) {
                let body = read_error_body(&mut response, &cancel).await?;
                return Err(non_audio_error(mime, &body));
            }
        }
        let hint = build_hint(content_type.as_deref(), url.path());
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
                    active_client,
                    url,
                    response,
                    len,
                    cancel,
                    download_gate,
                )
                .map_err(|err| AudioError(format!("Unable to initialize audio buffer: {err}")))?;
                return Ok(Self {
                    backend: MediaBackend::Range(range_media),
                    hint,
                });
            }
        }
        let stream = ResponseSourceStream::new(active_client, url, response);
        Self::from_source_stream_with_hint(stream, false, cancel, download_gate, hint).await
    }

    async fn from_source_stream_with_hint<S>(
        stream: S,
        seekable: bool,
        cancel: CancellationToken,
        download_gate: Option<Arc<DownloadGate>>,
        hint: Hint,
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
            hint,
        })
    }

    fn open_local_file(
        url: &Url,
        cancel: CancellationToken,
        download_gate: Option<Arc<DownloadGate>>,
    ) -> Result<Self, AudioError> {
        let path = url
            .to_file_path()
            .map_err(|()| AudioError("Invalid local audio path".into()))?;
        let file = File::open(&path)
            .map_err(|err| AudioError(format!("Unable to open local audio file: {err}")))?;
        let meta = file
            .metadata()
            .map_err(|err| AudioError(format!("Unable to inspect local audio file: {err}")))?;
        if !meta.is_file() {
            return Err(AudioError("Local audio path is not a regular file".into()));
        }
        let len = meta.len();
        if len == 0 {
            return Err(AudioError("Local audio file is empty".into()));
        }
        let hint = build_hint(None, &path.to_string_lossy());
        if let Some(gate) = download_gate {
            gate.mark_ready();
        }
        Ok(Self {
            backend: MediaBackend::LocalFile {
                file,
                path,
                len,
                fully_buffered: Arc::new(AtomicBool::new(true)),
                cancel,
            },
            hint,
        })
    }

    pub(crate) fn preview_source(&self, enabled: bool) -> Option<crate::waveform::PreviewSource> {
        if !enabled {
            return None;
        }
        let hint = self.hint.clone();
        match &self.backend {
            MediaBackend::LocalFile { path, .. } => {
                Some(crate::waveform::PreviewSource::Local(path.clone(), hint))
            }
            MediaBackend::Range(range) => Some(crate::waveform::PreviewSource::Buffered(
                range.preview_reader(),
                hint,
            )),
            MediaBackend::Streaming { .. } => None,
        }
    }

    pub fn fully_buffered_flag(&self) -> Arc<AtomicBool> {
        match &self.backend {
            MediaBackend::LocalFile { fully_buffered, .. } => Arc::clone(fully_buffered),
            MediaBackend::Range(range) => range.fully_buffered_flag(),
            MediaBackend::Streaming { fully_buffered, .. } => Arc::clone(fully_buffered),
        }
    }

    pub(super) fn cancellation_token(&self) -> CancellationToken {
        match &self.backend {
            MediaBackend::LocalFile { cancel, .. } => cancel.clone(),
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
            Ok(()) => {
                reject_non_audio_payload(&header)?;
                compatibility::Format::detect(&header)
            }
            Err(error) if error.kind() == io::ErrorKind::UnexpectedEof => {
                reject_non_audio_payload(&header)?;
                None
            }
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
        let hint = self.hint.clone();
        DecoderStream::open_with_hint(Box::new(self), start, &hint)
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

fn build_http_client(
    ignore_ssl: bool,
    direct: bool,
    proxy_url: Option<&str>,
) -> Result<Client, AudioError> {
    let mut builder = Client::builder()
        .connect_timeout(HTTP_CONNECT_TIMEOUT)
        .read_timeout(HTTP_READ_TIMEOUT)
        .tcp_keepalive(HTTP_TCP_KEEPALIVE)
        .tcp_nodelay(true)
        .user_agent("Hibiki/0.1.0")
        .danger_accept_invalid_certs(ignore_ssl);
    if direct {
        builder = builder.no_proxy();
    } else if let Some(url) = proxy_url {
        let proxy = reqwest::Proxy::all(url)
            .map_err(|error| AudioError(format!("Invalid proxy URL: {error}")))?;
        builder = builder.no_proxy().proxy(proxy);
    }
    builder
        .build()
        .map_err(|error| AudioError(format!("Unable to configure HTTP client: {error}")))
}

fn ignore_ssl_enabled() -> bool {
    match IGNORE_SSL_OVERRIDE.load(Ordering::Acquire) {
        1 => true,
        0 => false,
        _ => std::env::var("FEISHIN_IGNORE_SSL").is_ok_and(|value| value == "1"),
    }
}

pub(crate) fn should_bypass_proxy(url: &Url) -> bool {
    let Some(host) = url.host_str() else {
        return false;
    };
    let stripped = host.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = stripped.parse::<IpAddr>() {
        return match ip {
            IpAddr::V4(v4) => {
                let o = v4.octets();
                v4.is_loopback()
                    || v4.is_private()
                    || v4.is_link_local()
                    || (o[0] == 100 && (o[1] & 0b1100_0000) == 64)
            }
            IpAddr::V6(v6) => {
                v6.is_loopback()
                    || (v6.segments()[0] & 0xfe00) == 0xfc00
                    || (v6.segments()[0] & 0xffc0) == 0xfe80
            }
        };
    }
    let lower = stripped.to_ascii_lowercase();
    lower == "localhost"
        || !lower.contains('.')
        || lower.ends_with(".local")
        || lower.ends_with(".localhost")
        || lower.ends_with(".lan")
        || lower.ends_with(".internal")
        || lower.ends_with(".home")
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
        let response = apply_host_headers(self.client.get(self.url.clone()), &self.url)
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

fn response_content_type(response: &Response) -> Option<String> {
    response
        .headers()
        .get("content-type")?
        .to_str()
        .ok()
        .and_then(normalize_content_type)
}

fn normalize_content_type(raw: &str) -> Option<String> {
    let mime = raw
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    (!mime.is_empty()).then_some(mime)
}

fn is_non_audio_mime(mime: &str) -> bool {
    mime.starts_with("text/")
        || matches!(
            mime,
            "application/json"
                | "application/xml"
                | "application/xhtml+xml"
                | "application/problem+json"
        )
}

async fn read_error_body(
    response: &mut Response,
    cancel: &CancellationToken,
) -> Result<Vec<u8>, AudioError> {
    let mut body = Vec::new();
    while body.len() < MAX_ERROR_BODY_BYTES {
        let chunk = tokio::select! {
            _ = cancel.cancelled() => return Err(AudioError("Cancelled".into())),
            chunk = response.chunk() => chunk.map_err(|error| {
                AudioError(sanitize_error(&format!(
                    "Unable to read non-audio server response: {error}"
                )))
            })?,
        };
        let Some(chunk) = chunk else {
            break;
        };
        let remaining = MAX_ERROR_BODY_BYTES - body.len();
        body.extend_from_slice(&chunk[..chunk.len().min(remaining)]);
    }
    Ok(body)
}

fn non_audio_error(mime: &str, body: &[u8]) -> AudioError {
    let text = String::from_utf8_lossy(body);
    let raw = match extract_server_error(&text) {
        Some(message) => format!("Audio server returned non-audio content ({mime}): {message}"),
        None => format!("Audio server returned non-audio content ({mime})"),
    };
    AudioError(sanitize_error(&raw))
}

fn extract_server_error(body: &str) -> Option<String> {
    extract_xml_message(body).or_else(|| extract_json_message(body))
}

fn extract_xml_message(body: &str) -> Option<String> {
    let index = body.find("message=")?;
    let rest = body[index + "message=".len()..].trim_start();
    let quote = rest.chars().next()?;
    if quote != '"' && quote != '\'' {
        return None;
    }
    let rest = &rest[1..];
    let end = rest.find(quote)?;
    let message = rest[..end].trim();
    (!message.is_empty()).then(|| message.to_owned())
}

fn extract_json_message(body: &str) -> Option<String> {
    let index = body.find("\"message\"")?;
    let rest = body[index + "\"message\"".len()..].trim_start();
    let rest = rest.strip_prefix(':')?.trim_start().strip_prefix('"')?;
    let mut value = String::new();
    let mut chars = rest.chars();
    while let Some(ch) = chars.next() {
        match ch {
            '"' => {
                let message = value.trim();
                return (!message.is_empty()).then(|| message.to_owned());
            }
            '\\' => match chars.next()? {
                'n' => value.push('\n'),
                'r' => value.push('\r'),
                't' => value.push('\t'),
                '"' => value.push('"'),
                '\\' => value.push('\\'),
                '/' => value.push('/'),
                'u' => {
                    let hex: String = chars.by_ref().take(4).collect();
                    if let Ok(code) = u32::from_str_radix(&hex, 16) {
                        if let Some(ch) = char::from_u32(code) {
                            value.push(ch);
                        }
                    }
                }
                other => value.push(other),
            },
            ch => value.push(ch),
        }
    }
    None
}

fn build_hint(content_type: Option<&str>, url_path: &str) -> Hint {
    let mut hint = Hint::new();
    if let Some(mime) = content_type.and_then(normalize_content_type) {
        if is_media_mime_for_hint(&mime) {
            hint.mime_type(&mime);
        }
    }
    if let Some(extension) = media_extension(url_path) {
        hint.with_extension(&extension);
    }
    hint
}

fn is_media_mime_for_hint(mime: &str) -> bool {
    !matches!(mime, "application/octet-stream" | "binary/octet-stream")
        && (mime.starts_with("audio/") || mime.starts_with("video/") || mime == "application/ogg")
}

fn media_extension(url_path: &str) -> Option<String> {
    let filename = url_path.rsplit('/').next()?;
    let (_, extension) = filename.rsplit_once('.')?;
    if extension.is_empty() || is_non_media_extension(extension) {
        return None;
    }
    if !extension.bytes().all(|byte| byte.is_ascii_alphanumeric()) {
        return None;
    }
    if extension.eq_ignore_ascii_case("m4s") {
        return Some("m4a".to_string());
    }
    Some(extension.to_ascii_lowercase())
}

fn is_non_media_extension(extension: &str) -> bool {
    const NON_MEDIA: [&str; 5] = ["view", "php", "aspx", "cgi", "do"];
    NON_MEDIA
        .iter()
        .any(|candidate| extension.eq_ignore_ascii_case(candidate))
}

fn reject_non_audio_payload(header: &[u8]) -> Result<(), AudioError> {
    let Some(kind) = non_audio_payload_kind(header) else {
        return Ok(());
    };
    Err(AudioError(format!(
        "Audio server returned non-audio {kind} content instead of an audio stream"
    )))
}

fn non_audio_payload_kind(header: &[u8]) -> Option<&'static str> {
    let header = header.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(header);
    let mut start = 0;
    while header.get(start).is_some_and(u8::is_ascii_whitespace) {
        start += 1;
    }
    let header = &header[start..];
    let starts = |prefix: &[u8]| {
        header
            .get(..prefix.len())
            .is_some_and(|candidate| candidate.eq_ignore_ascii_case(prefix))
    };
    if starts(b"<?xml") || starts(b"<subsonic-response") {
        Some("XML")
    } else if starts(b"{\"subsonic-response\"") {
        Some("JSON")
    } else if starts(b"<!doctype") || starts(b"<html") {
        Some("HTML")
    } else {
        None
    }
}

async fn connect_response(
    url: &Url,
    cancel: &CancellationToken,
    connection: MediaConnection,
    http_client: &HttpClient,
) -> Result<(Response, Client), AudioError> {
    let recovering = matches!(connection, MediaConnection::Recovering);
    let deadline = Instant::now() + RESUME_RETRY_WINDOW;
    let mut bypass_proxy = http_client.prefers_direct(url);
    let mut attempt = 0usize;
    loop {
        let timeout = if recovering {
            RESUME_CONNECT_TIMEOUT.min(deadline.saturating_duration_since(Instant::now()))
        } else {
            Duration::from_secs(20)
        };
        let primary_client = if bypass_proxy {
            &http_client.direct
        } else {
            &http_client.proxied
        };
        let request = apply_host_headers(primary_client.get(url.clone()), url).send();
        let result = tokio::select! {
            _ = cancel.cancelled() => return Err(AudioError("Cancelled".into())),
            result = tokio::time::timeout(timeout, request) => result,
        };
        let (result, used_client) = match result {
            Ok(Ok(response)) => (Ok(Ok(response)), primary_client.clone()),
            other if !bypass_proxy => {
                // If system proxy fails or times out, fall back to a direct connection.
                let fallback = apply_host_headers(http_client.direct.get(url.clone()), url).send();
                let direct_res = tokio::select! {
                    _ = cancel.cancelled() => return Err(AudioError("Cancelled".into())),
                    result = tokio::time::timeout(timeout, fallback) => result,
                };
                match direct_res {
                    Ok(Ok(response)) => {
                        http_client.remember_direct(url);
                        bypass_proxy = true;
                        (Ok(Ok(response)), http_client.direct.clone())
                    }
                    _ => (other, primary_client.clone()),
                }
            }
            other => (other, primary_client.clone()),
        };
        let (error, retryable) = match result {
            Ok(Ok(response)) => {
                let status = response.status();
                if status.is_success() {
                    return Ok((response, used_client));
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
            MediaBackend::LocalFile { file, .. } => file.read(buffer),
            MediaBackend::Range(range) => range.read(buffer),
            MediaBackend::Streaming { reader, .. } => reader.read(buffer),
        }
    }
}
impl Seek for NetworkMedia {
    fn seek(&mut self, position: SeekFrom) -> io::Result<u64> {
        match &mut self.backend {
            MediaBackend::LocalFile { file, .. } => file.seek(position),
            MediaBackend::Range(range) => range.seek(position),
            MediaBackend::Streaming { reader, .. } => reader.seek(position),
        }
    }
}
impl MediaSource for NetworkMedia {
    fn is_seekable(&self) -> bool {
        match &self.backend {
            MediaBackend::LocalFile { .. } => true,
            MediaBackend::Range(range) => range.is_seekable(),
            MediaBackend::Streaming { seekable, .. } => *seekable,
        }
    }
    fn byte_len(&self) -> Option<u64> {
        match &self.backend {
            MediaBackend::LocalFile { len, .. } => Some(*len),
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
        assert!(build_http_client(false, false, None).is_ok());
        assert!(build_http_client(true, false, None).is_ok());
        assert!(build_http_client(false, true, None).is_ok());
        assert!(build_http_client(true, true, None).is_ok());
        set_proxy_config(false, None);
        assert!(HttpClient::new().unwrap().prefers_direct(
            &Url::parse("https://upos-sz-mirrorcos.bilivideo.com/test.m4s").unwrap()
        ));
    }

    #[tokio::test]
    async fn network_media_survives_transient_range_failures_on_seek() {
        let payload: Vec<u8> = (0..(1024 * 1024)).map(|i| (i % 251) as u8).collect();
        let payload = Arc::new(payload);
        let stream = MockRangeStream::new(Arc::clone(&payload), Some(300 * 1024), 2, false);

        let cancel = CancellationToken::new();
        let mut media = NetworkMedia::from_source_stream_with_hint(
            stream,
            true,
            cancel.clone(),
            None,
            Hint::new(),
        )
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

    #[test]
    fn detects_non_audio_content_types_and_extracts_server_messages() {
        for mime in [
            "text/html; charset=utf-8",
            "TEXT/PLAIN",
            "application/json",
            "application/xml",
            "application/xhtml+xml",
            "application/problem+json",
        ] {
            let normalized = normalize_content_type(mime).unwrap();
            assert!(is_non_audio_mime(&normalized), "{mime}");
        }
        for mime in [
            "audio/flac",
            "video/mp4",
            "application/ogg",
            "application/octet-stream",
            "binary/octet-stream",
        ] {
            assert!(!is_non_audio_mime(mime), "{mime}");
        }

        let xml = r#"<?xml version="1.0"?><subsonic-response status="failed" message="Wrong credentials" version="1.16.1"/>"#;
        assert_eq!(
            extract_server_error(xml).as_deref(),
            Some("Wrong credentials")
        );

        let json =
            r#"{"subsonic-response":{"status":"failed","error":{"message":"Track not found"}}}"#;
        assert_eq!(
            extract_server_error(json).as_deref(),
            Some("Track not found")
        );

        let spaced_json = r#"{ "message" : "Bad \"token\"" }"#;
        assert_eq!(
            extract_server_error(spaced_json).as_deref(),
            Some("Bad \"token\"")
        );
        assert_eq!(extract_server_error("<html></html>"), None);
    }

    #[test]
    fn builds_probe_hints_from_media_mime_and_url_extension_only() {
        assert_eq!(
            normalize_content_type("Audio/FLAC; codecs=flac"),
            Some("audio/flac".into())
        );
        // Hint fields are private, so assert against symphonia's Debug representation.
        let hinted = format!(
            "{:?}",
            build_hint(Some("Audio/FLAC; codecs=flac"), "/rest/stream.FLAC")
        );
        assert!(
            hinted.contains("mime_type: Some(\"audio/flac\")"),
            "{hinted}"
        );
        assert!(hinted.contains("extension: Some(\"flac\")"), "{hinted}");

        let ogg = format!("{:?}", build_hint(Some("application/ogg"), "/music/track"));
        assert!(
            ogg.contains("mime_type: Some(\"application/ogg\")"),
            "{ogg}"
        );
        assert!(ogg.contains("extension: None"), "{ogg}");

        let generic = format!(
            "{:?}",
            build_hint(Some("application/octet-stream"), "/rest/stream.view")
        );
        assert!(generic.contains("extension: None"), "{generic}");
        assert!(generic.contains("mime_type: None"), "{generic}");

        let missing = format!("{:?}", build_hint(None, "/rest/download.php"));
        assert!(missing.contains("extension: None"), "{missing}");
        assert!(missing.contains("mime_type: None"), "{missing}");

        let binary = format!(
            "{:?}",
            build_hint(Some("binary/octet-stream"), "/rest/stream.mp3")
        );
        assert!(binary.contains("extension: Some(\"mp3\")"), "{binary}");
        assert!(binary.contains("mime_type: None"), "{binary}");
    }

    #[test]
    fn rejects_non_audio_payloads_sent_without_useful_content_type() {
        assert_eq!(
            non_audio_payload_kind(b"  <?xml version=\"1.0\"?>"),
            Some("XML")
        );
        assert_eq!(
            non_audio_payload_kind(b"<subsonic-response status=\"failed\">"),
            Some("XML")
        );
        assert_eq!(
            non_audio_payload_kind(b"{\"subsonic-response\":{\"status\":\"failed\"}}"),
            Some("JSON")
        );
        assert_eq!(
            non_audio_payload_kind(b"\n<!DOCTYPE html><html>"),
            Some("HTML")
        );
        assert_eq!(non_audio_payload_kind(b"<HTML><body>"), Some("HTML"));
        assert_eq!(non_audio_payload_kind(b"RIFF\0\0\0\0WAVEfmt "), None);
        assert_eq!(non_audio_payload_kind(b"OggS"), None);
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
        let mut media = NetworkMedia::from_source_stream_with_hint(
            stream,
            true,
            cancel.clone(),
            None,
            Hint::new(),
        )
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

    #[test]
    fn bypasses_proxy_for_private_local_and_tailscale_audio_hosts() {
        for local in [
            "http://127.0.0.1:4533/rest/stream?id=1",
            "http://192.168.1.50:4533/rest/stream?id=1",
            "http://10.0.0.5:4533/rest/stream?id=1",
            "http://100.88.1.2:4533/rest/stream?id=1",
            "http://nas.local:4533/rest/stream?id=1",
            "http://navidrome:4533/rest/stream?id=1",
        ] {
            let parsed = Url::parse(local).unwrap();
            assert!(should_bypass_proxy(&parsed), "expected bypass for {local}");
        }
        let remote = Url::parse("https://music.example.com/rest/stream?id=1").unwrap();
        assert!(!should_bypass_proxy(&remote));
    }

    #[test]
    fn http_client_caches_direct_origin_after_fallback() {
        // Only a proxy-enabled client consults the per-origin fallback cache.
        let client = HttpClient {
            proxy_enabled: true,
            ..HttpClient::new().unwrap()
        };
        let a = Url::parse("https://music.example.com/rest/stream?id=1").unwrap();
        let a2 = Url::parse("https://music.example.com/rest/stream?id=2").unwrap();
        let b = Url::parse("https://other.example.com/rest/stream?id=1").unwrap();

        assert!(!client.prefers_direct(&a));
        assert!(!client.prefers_direct(&b));

        client.remember_direct(&a);
        assert!(client.prefers_direct(&a));
        assert!(client.prefers_direct(&a2));
        assert!(!client.prefers_direct(&b));
    }

    #[tokio::test]
    async fn opens_decodes_and_seeks_local_wav_file_url() {
        let dir = tempfile::tempdir().unwrap();
        let wav_path = dir.path().join("local tone.wav");
        let sample_rate = 44_100u32;
        let frames = 44_100u32; // 1 second
        let data_len = frames * 4;
        let mut wav = Vec::with_capacity(44 + data_len as usize);
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&(36 + data_len).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes()); // PCM
        wav.extend_from_slice(&2u16.to_le_bytes()); // stereo
        wav.extend_from_slice(&sample_rate.to_le_bytes());
        wav.extend_from_slice(&(sample_rate * 4).to_le_bytes());
        wav.extend_from_slice(&4u16.to_le_bytes());
        wav.extend_from_slice(&16u16.to_le_bytes());
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&data_len.to_le_bytes());
        wav.resize(44 + data_len as usize, 0u8);
        std::fs::write(&wav_path, &wav).unwrap();

        let url = Url::from_file_path(&wav_path).unwrap();
        let gate = DownloadGate::new_pending();
        let client = HttpClient::new().unwrap();
        let cancel = CancellationToken::new();
        let media = NetworkMedia::open(
            url.as_str(),
            cancel.clone(),
            MediaConnection::Initial,
            &client,
            Some(Arc::clone(&gate)),
        )
        .await
        .expect("open local wav");

        assert!(gate.is_ready());
        assert!(media.fully_buffered_flag().load(Ordering::Acquire));
        assert!(media.is_seekable());
        assert_eq!(media.byte_len(), Some(wav.len() as u64));

        let mut decoder = media
            .open_decoder(0.25, &cancel, false)
            .expect("open decoder at 0.25s");
        assert_eq!(decoder.rate, sample_rate);
        assert!(decoder.seek(0.5).is_ok());

        let missing = Url::from_file_path(dir.path().join("missing.wav")).unwrap();
        assert!(NetworkMedia::open(
            missing.as_str(),
            cancel,
            MediaConnection::Initial,
            &client,
            None,
        )
        .await
        .is_err());
    }

    #[test]
    fn detects_bilibili_cdn_hosts_and_maps_m4s_extension() {
        for host in [
            "upos-sz-mirrorcos.bilivideo.com",
            "xy123.mcdn.bilivideo.cn",
            "www.bilibili.com",
            "cn-hb-1.acgvideo.com",
            "i0.hdslb.com",
            "BILIVIDEO.COM",
        ] {
            assert!(
                is_bilibili_cdn_host(host),
                "expected bilibili CDN match for {host}"
            );
        }
        for host in [
            "music.example.com",
            "notbilivideo.com",
            "bilivideo.com.evil.example",
        ] {
            assert!(
                !is_bilibili_cdn_host(host),
                "did not expect bilibili CDN match for {host}"
            );
        }
        assert_eq!(
            media_extension("/upgcxcode/12/34/1234-1-30280.m4s").as_deref(),
            Some("m4a")
        );
        assert_eq!(
            media_extension("/upgcxcode/12/34/1234-1-30251.M4S").as_deref(),
            Some("m4a")
        );
        assert_eq!(
            media_extension("/rest/stream/song.flac").as_deref(),
            Some("flac")
        );
    }
}
