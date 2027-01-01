use super::{storage::DownloadedRanges, storage::RangeStorage, RangeByteSource, RangeMedia};
use bytes::Bytes;
use std::{
    io::{self, Read, Seek, SeekFrom},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;

struct MockRangeSource {
    payload: Arc<Vec<u8>>,
    cursor: usize,
    chunk_size: usize,
    stall_initial_at: Option<usize>,
    post_seek_chunk_delay: Option<Duration>,
    bytes_since_seek: usize,
    in_initial_pass: bool,
    fail_first_seeks: usize,
    seek_calls: Arc<Mutex<Vec<u64>>>,
    bytes_transferred: Arc<AtomicUsize>,
    unblock: Arc<Notify>,
}

impl MockRangeSource {
    fn new(
        payload: Arc<Vec<u8>>,
        chunk_size: usize,
        stall_initial_at: Option<usize>,
        fail_first_seeks: usize,
    ) -> Self {
        Self {
            payload,
            cursor: 0,
            chunk_size,
            stall_initial_at,
            post_seek_chunk_delay: None,
            bytes_since_seek: 0,
            in_initial_pass: true,
            fail_first_seeks,
            seek_calls: Arc::new(Mutex::new(Vec::new())),
            bytes_transferred: Arc::new(AtomicUsize::new(0)),
            unblock: Arc::new(Notify::new()),
        }
    }

    fn with_post_seek_chunk_delay(mut self, delay: Duration) -> Self {
        self.post_seek_chunk_delay = Some(delay);
        self
    }
}

impl RangeByteSource for MockRangeSource {
    async fn next_chunk(&mut self) -> Option<Result<Bytes, io::Error>> {
        if self.in_initial_pass {
            if let Some(stall) = self.stall_initial_at {
                if self.cursor >= stall {
                    self.unblock.notified().await;
                }
            }
        } else if self.bytes_since_seek > 0 {
            if let Some(delay) = self.post_seek_chunk_delay {
                tokio::time::sleep(delay).await;
            }
        }
        if self.cursor >= self.payload.len() {
            return None;
        }
        let cap = if self.in_initial_pass {
            self.stall_initial_at
                .map_or(self.payload.len(), |s| s.min(self.payload.len()))
        } else {
            self.payload.len()
        };
        if self.cursor >= cap {
            return None;
        }
        let end = (self.cursor + self.chunk_size).min(cap);
        let chunk = Bytes::copy_from_slice(&self.payload[self.cursor..end]);
        self.cursor = end;
        self.bytes_since_seek += chunk.len();
        self.bytes_transferred
            .fetch_add(chunk.len(), Ordering::Relaxed);
        tokio::task::yield_now().await;
        Some(Ok(chunk))
    }

    async fn seek_to(&mut self, offset: u64) -> io::Result<u64> {
        let mut calls = self.seek_calls.lock().unwrap();
        calls.push(offset);
        let attempt = calls.len();
        drop(calls);
        if attempt <= self.fail_first_seeks {
            return Err(io::Error::other("injected range error"));
        }
        self.in_initial_pass = false;
        self.bytes_since_seek = 0;
        self.cursor = (offset as usize).min(self.payload.len());
        Ok(self.cursor as u64)
    }
}

#[test]
fn downloaded_ranges_merges_and_finds_gaps_after_cursor_first() {
    let mut ranges = DownloadedRanges::default();
    ranges.insert(0, 100);
    ranges.insert(200, 300);
    ranges.insert(100, 200);
    assert_eq!(ranges.available_from(0), 300);
    assert_eq!(ranges.available_from(250), 50);
    assert_eq!(ranges.available_from(300), 0);

    ranges.insert(900, 1000);
    assert_eq!(ranges.next_gap(900, 1000), Some(300));
    assert_eq!(ranges.next_gap(500, 1000), Some(500));

    ranges.insert(300, 900);
    assert!(ranges.is_complete(1000));
    assert_eq!(ranges.next_gap(0, 1000), None);
}

#[tokio::test]
async fn near_eof_seek_jumps_directly_without_downloading_skipped_middle() {
    let total = 4 * 1024 * 1024;
    let payload: Vec<u8> = (0..total).map(|i| (i % 251) as u8).collect();
    let payload = Arc::new(payload);

    let source = MockRangeSource::new(Arc::clone(&payload), 16 * 1024, Some(32 * 1024), 0)
        .with_post_seek_chunk_delay(Duration::from_millis(10));
    let seek_calls = Arc::clone(&source.seek_calls);
    let bytes_transferred = Arc::clone(&source.bytes_transferred);

    let cancel = CancellationToken::new();
    let mut media =
        RangeMedia::from_source(source, total as u64, cancel.clone(), None).expect("range media");

    let target = (total - 128) as u64;
    let cancel_on_read = cancel.clone();
    tokio::task::spawn_blocking(move || {
        let mut head = [0u8; 4096];
        media.read_exact(&mut head).expect("read start");
        assert_eq!(&head[..], &payload[..4096]);

        assert_eq!(media.seek(SeekFrom::Start(target)).unwrap(), target);
        let mut tail = [0u8; 128];
        media.read_exact(&mut tail).expect("read last 128 bytes");
        cancel_on_read.cancel();
        assert_eq!(&tail[..], &payload[total - 128..total]);
    })
    .await
    .unwrap();

    let calls = seek_calls.lock().unwrap().clone();
    assert_eq!(
        calls.first().copied(),
        Some(target),
        "expected first seek to {target}, got {calls:?}"
    );
    assert!(
        bytes_transferred.load(Ordering::Relaxed) < 128 * 1024,
        "downloaded too much before near-EOF read: {}",
        bytes_transferred.load(Ordering::Relaxed)
    );
}

#[tokio::test]
async fn flac_style_binary_search_probes_succeed_with_minimal_transfer() {
    let total = 4 * 1024 * 1024;
    let payload: Vec<u8> = (0..total).map(|i| ((i * 31) % 251) as u8).collect();
    let payload = Arc::new(payload);

    let source = MockRangeSource::new(Arc::clone(&payload), 16 * 1024, Some(32 * 1024), 0)
        .with_post_seek_chunk_delay(Duration::from_millis(10));
    let bytes_transferred = Arc::clone(&source.bytes_transferred);

    let cancel = CancellationToken::new();
    let mut media =
        RangeMedia::from_source(source, total as u64, cancel.clone(), None).expect("range media");

    let probes = [
        total / 2,
        total * 3 / 4,
        total * 7 / 8,
        total * 15 / 16,
        total * 19 / 20,
        total * 189 / 200,
    ];
    let cancel_on_done = cancel.clone();
    tokio::task::spawn_blocking(move || {
        let mut buf = [0u8; 512];
        for offset in probes {
            media.seek(SeekFrom::Start(offset as u64)).unwrap();
            media.read_exact(&mut buf).unwrap();
            assert_eq!(&buf[..], &payload[offset..offset + 512]);
        }
        cancel_on_done.cancel();
    })
    .await
    .unwrap();

    assert!(
        bytes_transferred.load(Ordering::Relaxed) < 1024 * 1024,
        "binary search probes transferred too much: {}",
        bytes_transferred.load(Ordering::Relaxed)
    );
}

#[tokio::test]
async fn transient_range_failure_retries_and_cancels_wake_blocked_reader() {
    let total = 512 * 1024;
    let payload: Vec<u8> = (0..total).map(|i| (i % 199) as u8).collect();
    let payload = Arc::new(payload);

    let source = MockRangeSource::new(Arc::clone(&payload), 16 * 1024, Some(16 * 1024), 1);
    let seek_calls = Arc::clone(&source.seek_calls);
    let cancel = CancellationToken::new();
    let mut media =
        RangeMedia::from_source(source, total as u64, cancel.clone(), None).expect("range media");

    let payload_check = Arc::clone(&payload);
    tokio::task::spawn_blocking(move || {
        let target = 400 * 1024;
        media.seek(SeekFrom::Start(target as u64)).unwrap();
        let mut buf = [0u8; 1024];
        media.read_exact(&mut buf).unwrap();
        assert_eq!(&buf[..], &payload_check[target..target + 1024]);
    })
    .await
    .unwrap();
    assert!(seek_calls.lock().unwrap().len() >= 2);
    cancel.cancel();

    // Verify cancellation promptly unblocks a reader waiting on stalled data.
    let source2 = MockRangeSource::new(Arc::clone(&payload), 16 * 1024, Some(0), 0);
    let cancel2 = CancellationToken::new();
    let mut media2 =
        RangeMedia::from_source(source2, total as u64, cancel2.clone(), None).expect("range media");
    let cancel_trigger = cancel2.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(30)).await;
        cancel_trigger.cancel();
    });
    let err = tokio::task::spawn_blocking(move || {
        let mut buf = [0u8; 64];
        media2.read(&mut buf).unwrap_err()
    })
    .await
    .unwrap();
    assert_eq!(err.kind(), io::ErrorKind::Interrupted);
}

#[test]
fn temp_file_range_storage_supports_high_offset_write_and_backfill() {
    let storage = RangeStorage::new_temp_file().unwrap();
    storage.write_at(2 * 1024 * 1024, b"tail-bytes").unwrap();
    storage.write_at(64 * 1024, b"mid-bytes").unwrap();

    let mut tail = [0u8; 10];
    assert_eq!(storage.read_at(2 * 1024 * 1024, &mut tail).unwrap(), 10);
    assert_eq!(&tail, b"tail-bytes");

    let mut mid = [0u8; 9];
    assert_eq!(storage.read_at(64 * 1024, &mut mid).unwrap(), 9);
    assert_eq!(&mid, b"mid-bytes");
}

#[tokio::test]
async fn waveform_preview_never_seeks_the_downloader_or_playback_cursor() {
    let total = 512 * 1024;
    let source = MockRangeSource::new(Arc::new(vec![42; total]), 16384, Some(16384), 0);
    let calls = source.seek_calls.clone();
    let cancel = CancellationToken::new();
    let media = RangeMedia::from_source(source, total as u64, cancel.clone(), None).unwrap();
    let mut reader = media.preview_reader();
    let (tx, rx) = tokio::sync::oneshot::channel();
    let task = tokio::task::spawn_blocking(move || {
        let mut buf = [0; 128];
        reader.read_exact(&mut buf).unwrap();
        assert_eq!(buf, [42; 128]);
        reader.seek(SeekFrom::End(-128)).unwrap();
        tx.send(()).unwrap();
        reader.read_exact(&mut buf)
    });
    rx.await.unwrap();
    tokio::time::sleep(Duration::from_millis(25)).await;
    assert_eq!(media.pos, 0);
    assert!(calls.lock().unwrap().is_empty());
    drop(media);
    assert!(tokio::time::timeout(Duration::from_secs(1), task)
        .await
        .unwrap()
        .unwrap()
        .is_err());
    assert!(!cancel.is_cancelled());
}
