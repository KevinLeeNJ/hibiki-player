mod preview;
mod storage;

use super::{
    apply_host_headers, DownloadGate, MAX_CONSECUTIVE_RECONNECTS, MEMORY_STORAGE_LIMIT_BYTES,
    STREAM_RETRY_TIMEOUT,
};
use bytes::Bytes;
use futures_core::Stream;
use std::{
    future::Future,
    io::{self, Read, Seek, SeekFrom},
    pin::Pin,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Condvar, Mutex,
    },
    time::Duration,
};
use storage::{DownloadedRanges, RangeStorage};
use stream_download::http::reqwest::{self, header::RANGE, Client, Response, StatusCode, Url};
use symphonia::core::io::MediaSource;
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;

const RANGE_RETRY_DELAYS: [Duration; 3] = [
    Duration::from_millis(150),
    Duration::from_millis(400),
    Duration::from_millis(1000),
];
const NEARBY_AHEAD_THRESHOLD: u64 = 128 * 1024;
const ALREADY_BUFFERED_SKIP_THRESHOLD: u64 = 256 * 1024;

pub(super) trait RangeByteSource: Send + 'static {
    fn next_chunk(&mut self) -> impl Future<Output = Option<Result<Bytes, io::Error>>> + Send;
    fn seek_to(&mut self, offset: u64) -> impl Future<Output = io::Result<u64>> + Send;
}

type BoxByteStream = Pin<Box<dyn Stream<Item = Result<Bytes, reqwest::Error>> + Send + Sync>>;

pub(super) struct HttpRangeSource {
    client: Client,
    url: Url,
    stream: BoxByteStream,
}

impl HttpRangeSource {
    pub fn new(client: Client, url: Url, initial_response: Response) -> Self {
        Self {
            client,
            url,
            stream: Box::pin(initial_response.bytes_stream()),
        }
    }

    async fn open_range_once(&self, offset: u64) -> io::Result<(u64, BoxByteStream)> {
        let response = apply_host_headers(
            self.client
                .get(self.url.clone())
                .header(RANGE, format!("bytes={offset}-")),
            &self.url,
        )
        .send()
        .await
        .map_err(|err| io::Error::other(err.to_string()))?;
        let status = response.status();
        if status == StatusCode::PARTIAL_CONTENT {
            Ok((offset, Box::pin(response.bytes_stream())))
        } else if status.is_success() {
            Ok((0, Box::pin(response.bytes_stream())))
        } else {
            Err(io::Error::other(format!(
                "HTTP range request returned status {}",
                status.as_u16()
            )))
        }
    }
}

impl RangeByteSource for HttpRangeSource {
    async fn next_chunk(&mut self) -> Option<Result<Bytes, io::Error>> {
        let next = std::future::poll_fn(|cx| self.stream.as_mut().poll_next(cx)).await;
        next.map(|res| res.map_err(|err| io::Error::other(err.to_string())))
    }

    async fn seek_to(&mut self, offset: u64) -> io::Result<u64> {
        let (actual_offset, stream) = self.open_range_once(offset).await?;
        self.stream = stream;
        Ok(actual_offset)
    }
}

struct SharedState {
    ranges: DownloadedRanges,
    active_cursor: u64,
    pending_seek: Option<u64>,
    failed: Option<String>,
    cancelled: bool,
}

struct SharedSync {
    state: Mutex<SharedState>,
    cvar: Condvar,
    seek_notify: Notify,
}

pub(crate) struct RangeMedia {
    storage: Arc<RangeStorage>,
    shared: Arc<SharedSync>,
    cancel: CancellationToken,
    download_task: tokio::task::JoinHandle<()>,
    download_gate: Option<Arc<DownloadGate>>,
    fully_buffered: Arc<AtomicBool>,
    content_length: u64,
    pos: u64,
}

impl RangeMedia {
    pub fn from_http_response(
        client: Client,
        url: Url,
        initial_response: Response,
        content_length: u64,
        cancel: CancellationToken,
        download_gate: Option<Arc<DownloadGate>>,
    ) -> io::Result<Self> {
        let source = HttpRangeSource::new(client, url, initial_response);
        Self::from_source(source, content_length, cancel, download_gate)
    }

    pub(super) fn from_source<S: RangeByteSource>(
        source: S,
        content_length: u64,
        cancel: CancellationToken,
        download_gate: Option<Arc<DownloadGate>>,
    ) -> io::Result<Self> {
        let storage = RangeStorage::new(content_length, MEMORY_STORAGE_LIMIT_BYTES)?;
        let shared = Arc::new(SharedSync {
            state: Mutex::new(SharedState {
                ranges: DownloadedRanges::default(),
                active_cursor: 0,
                pending_seek: None,
                failed: None,
                cancelled: false,
            }),
            cvar: Condvar::new(),
            seek_notify: Notify::new(),
        });
        let fully_buffered = Arc::new(AtomicBool::new(content_length == 0));
        if content_length == 0 {
            if let Some(gate) = &download_gate {
                gate.mark_ready();
            }
        }
        let cancel = cancel.child_token();
        let download_task = tokio::spawn(download_loop(
            source,
            Arc::clone(&storage),
            Arc::clone(&shared),
            cancel.clone(),
            download_gate.clone(),
            Arc::clone(&fully_buffered),
            content_length,
        ));
        Ok(Self {
            storage,
            shared,
            cancel,
            download_task,
            download_gate,
            fully_buffered,
            content_length,
            pos: 0,
        })
    }

    pub fn fully_buffered_flag(&self) -> Arc<AtomicBool> {
        Arc::clone(&self.fully_buffered)
    }

    pub fn cancellation_token(&self) -> CancellationToken {
        self.cancel.clone()
    }
}

async fn download_loop<S: RangeByteSource>(
    mut source: S,
    storage: Arc<RangeStorage>,
    shared: Arc<SharedSync>,
    cancel: CancellationToken,
    download_gate: Option<Arc<DownloadGate>>,
    fully_buffered: Arc<AtomicBool>,
    content_length: u64,
) {
    let mut cursor = 0u64;
    let mut consecutive_reconnects = 0usize;

    loop {
        if let Some(target) = take_pending_seek(&shared, content_length) {
            if !seek_source(
                &mut source,
                &shared,
                &download_gate,
                &cancel,
                target,
                &mut cursor,
            )
            .await
            {
                return;
            }
            consecutive_reconnects = 0;
            continue;
        }

        if cursor >= content_length || is_already_complete(&shared, content_length) {
            if let Some(next_gap) = next_gap_or_finish(
                &shared,
                &download_gate,
                &fully_buffered,
                cursor,
                content_length,
            ) {
                if !seek_source(
                    &mut source,
                    &shared,
                    &download_gate,
                    &cancel,
                    next_gap,
                    &mut cursor,
                )
                .await
                {
                    return;
                }
                continue;
            }
            return;
        }

        let skip_ahead = available_at(&shared, cursor);
        if skip_ahead >= ALREADY_BUFFERED_SKIP_THRESHOLD {
            if let Some(next_gap) = next_gap_or_finish(
                &shared,
                &download_gate,
                &fully_buffered,
                cursor,
                content_length,
            ) {
                if next_gap != cursor {
                    if !seek_source(
                        &mut source,
                        &shared,
                        &download_gate,
                        &cancel,
                        next_gap,
                        &mut cursor,
                    )
                    .await
                    {
                        return;
                    }
                    continue;
                }
            } else {
                return;
            }
        }

        let next = tokio::select! {
            biased;
            _ = cancel.cancelled() => {
                mark_cancelled(&shared);
                return;
            }
            _ = shared.seek_notify.notified() => continue,
            chunk = tokio::time::timeout(STREAM_RETRY_TIMEOUT, source.next_chunk()) => chunk,
        };

        match next {
            Ok(Some(Ok(bytes))) if !bytes.is_empty() => {
                let remaining = (content_length - cursor) as usize;
                let write_len = bytes.len().min(remaining);
                if let Err(err) = storage.write_at(cursor, &bytes[..write_len]) {
                    fail_download(
                        &shared,
                        &download_gate,
                        format!("Storage write failed: {err}"),
                    );
                    return;
                }
                let new_cursor = cursor + write_len as u64;
                let completed = record_chunk(&shared, cursor, new_cursor, content_length);
                cursor = new_cursor;
                consecutive_reconnects = 0;
                if completed {
                    fully_buffered.store(true, Ordering::Release);
                    if let Some(gate) = &download_gate {
                        gate.mark_ready();
                    }
                    return;
                }
            }
            Ok(Some(Ok(_))) => continue,
            Ok(None) | Ok(Some(Err(_))) | Err(_) => {
                consecutive_reconnects += 1;
                if consecutive_reconnects > MAX_CONSECUTIVE_RECONNECTS {
                    fail_download(&shared, &download_gate, "stream failed to download".into());
                    return;
                }
                let reconnect_target = take_pending_seek(&shared, content_length).unwrap_or(cursor);
                if !seek_source(
                    &mut source,
                    &shared,
                    &download_gate,
                    &cancel,
                    reconnect_target,
                    &mut cursor,
                )
                .await
                {
                    return;
                }
            }
        }
    }
}

async fn seek_source<S: RangeByteSource>(
    source: &mut S,
    shared: &Arc<SharedSync>,
    download_gate: &Option<Arc<DownloadGate>>,
    cancel: &CancellationToken,
    target: u64,
    cursor: &mut u64,
) -> bool {
    let mut current_target = target;
    let mut retry_idx = 0usize;
    loop {
        let result = tokio::select! {
            biased;
            _ = cancel.cancelled() => {
                mark_cancelled(shared);
                return false;
            }
            _ = shared.seek_notify.notified() => {
                if let Some(newer) = take_pending_seek(shared, u64::MAX) {
                    current_target = newer;
                    retry_idx = 0;
                }
                continue;
            }
            res = tokio::time::timeout(STREAM_RETRY_TIMEOUT, source.seek_to(current_target)) => res,
        };
        let err_message = match result {
            Ok(Ok(actual_offset)) => {
                *cursor = actual_offset;
                let mut state = shared.state.lock().unwrap();
                state.active_cursor = actual_offset;
                return true;
            }
            Ok(Err(err)) => err.to_string(),
            Err(_) => "Audio stream range request timed out".to_string(),
        };
        let Some(&delay) = RANGE_RETRY_DELAYS.get(retry_idx) else {
            fail_download(shared, download_gate, err_message);
            return false;
        };
        retry_idx += 1;
        tokio::select! {
            biased;
            _ = cancel.cancelled() => {
                mark_cancelled(shared);
                return false;
            }
            _ = shared.seek_notify.notified() => {
                if let Some(newer) = take_pending_seek(shared, u64::MAX) {
                    current_target = newer;
                    retry_idx = 0;
                }
            }
            _ = tokio::time::sleep(delay) => {}
        }
    }
}

fn take_pending_seek(shared: &Arc<SharedSync>, content_length: u64) -> Option<u64> {
    let mut state = shared.state.lock().unwrap();
    let target = state.pending_seek.take()?.min(content_length);
    state.active_cursor = target;
    Some(target)
}

fn available_at(shared: &Arc<SharedSync>, pos: u64) -> u64 {
    shared.state.lock().unwrap().ranges.available_from(pos)
}

fn is_already_complete(shared: &Arc<SharedSync>, content_length: u64) -> bool {
    shared
        .state
        .lock()
        .unwrap()
        .ranges
        .is_complete(content_length)
}

fn next_gap_or_finish(
    shared: &Arc<SharedSync>,
    download_gate: &Option<Arc<DownloadGate>>,
    fully_buffered: &Arc<AtomicBool>,
    cursor: u64,
    content_length: u64,
) -> Option<u64> {
    let mut state = shared.state.lock().unwrap();
    if let Some(next_gap) = state.ranges.next_gap(cursor, content_length) {
        state.active_cursor = next_gap;
        return Some(next_gap);
    }
    fully_buffered.store(true, Ordering::Release);
    if let Some(gate) = download_gate {
        gate.mark_ready();
    }
    shared.cvar.notify_all();
    None
}

fn record_chunk(shared: &Arc<SharedSync>, start: u64, end: u64, content_length: u64) -> bool {
    let mut state = shared.state.lock().unwrap();
    state.ranges.insert(start, end);
    state.active_cursor = end;
    let complete = state.ranges.is_complete(content_length);
    shared.cvar.notify_all();
    complete
}

fn fail_download(
    shared: &Arc<SharedSync>,
    download_gate: &Option<Arc<DownloadGate>>,
    message: String,
) {
    let mut state = shared.state.lock().unwrap();
    state.failed = Some(message);
    if let Some(gate) = download_gate {
        gate.mark_ready();
    }
    shared.cvar.notify_all();
}

fn mark_cancelled(shared: &Arc<SharedSync>) {
    let mut state = shared.state.lock().unwrap();
    state.cancelled = true;
    shared.cvar.notify_all();
}

impl Read for RangeMedia {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if buf.is_empty() || self.pos >= self.content_length {
            return Ok(0);
        }
        let available = {
            let mut state = self
                .shared
                .state
                .lock()
                .map_err(|_| io::Error::other("Download state poisoned"))?;
            loop {
                let avail = state.ranges.available_from(self.pos);
                if avail > 0 {
                    break avail;
                }
                if let Some(err) = state.failed.clone() {
                    return Err(io::Error::other(err));
                }
                if state.cancelled || self.cancel.is_cancelled() {
                    return Err(io::Error::new(io::ErrorKind::Interrupted, "Cancelled"));
                }
                let far_from_stream = self.pos < state.active_cursor
                    || self.pos > state.active_cursor.saturating_add(NEARBY_AHEAD_THRESHOLD);
                if far_from_stream && state.pending_seek != Some(self.pos) {
                    state.pending_seek = Some(self.pos);
                    state.active_cursor = self.pos;
                    self.shared.seek_notify.notify_one();
                }
                state = self
                    .shared
                    .cvar
                    .wait(state)
                    .map_err(|_| io::Error::other("Download state poisoned"))?;
            }
        };
        let to_read = usize::try_from(available)
            .unwrap_or(usize::MAX)
            .min(buf.len());
        let read = self.storage.read_at(self.pos, &mut buf[..to_read])?;
        self.pos += read as u64;
        Ok(read)
    }
}

impl Seek for RangeMedia {
    fn seek(&mut self, position: SeekFrom) -> io::Result<u64> {
        let target: i128 = match position {
            SeekFrom::Start(offset) => i128::from(offset),
            SeekFrom::Current(delta) => i128::from(self.pos) + i128::from(delta),
            SeekFrom::End(delta) => i128::from(self.content_length) + i128::from(delta),
        };
        if target < 0 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Cannot seek before start of audio stream",
            ));
        }
        self.pos = u64::try_from(target)
            .unwrap_or(self.content_length)
            .min(self.content_length);
        Ok(self.pos)
    }
}

impl MediaSource for RangeMedia {
    fn is_seekable(&self) -> bool {
        true
    }

    fn byte_len(&self) -> Option<u64> {
        Some(self.content_length)
    }
}

impl Drop for RangeMedia {
    fn drop(&mut self) {
        self.cancel.cancel();
        self.download_task.abort();
        if let Some(gate) = &self.download_gate {
            gate.mark_ready();
        }
    }
}

#[cfg(test)]
mod tests;
