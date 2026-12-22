use futures_core::Stream;
use std::{
    io,
    pin::Pin,
    task::{Context, Poll},
    time::Duration,
};
use stream_download::source::SourceStream;

const RANGE_RETRY_DELAYS: [Duration; 3] = [
    Duration::from_millis(150),
    Duration::from_millis(400),
    Duration::from_millis(1000),
];

/// Wraps a `SourceStream` so transient Range/socket errors during seeks
/// and gap-fills retry with backoff (and fall back to open-ended ranges when
/// bounded ranges are rejected) instead of failing the stream immediately.
pub(super) struct ResilientSourceStream<S> {
    inner: S,
    seekable: bool,
}

impl<S> ResilientSourceStream<S> {
    pub(super) fn new(inner: S, seekable: bool) -> Self {
        Self { inner, seekable }
    }
}

impl<S: Stream + Unpin> Stream for ResilientSourceStream<S> {
    type Item = S::Item;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        Pin::new(&mut self.inner).poll_next(cx)
    }
}

impl<S: SourceStream> SourceStream for ResilientSourceStream<S> {
    type Params = S::Params;
    type StreamCreationError = S::StreamCreationError;

    async fn create(params: Self::Params) -> Result<Self, Self::StreamCreationError> {
        S::create(params).await.map(|inner| {
            let seekable = inner.supports_seek();
            Self::new(inner, seekable)
        })
    }

    fn content_length(&self) -> Option<u64> {
        self.inner.content_length()
    }

    fn supports_seek(&self) -> bool {
        self.seekable
    }

    async fn seek_range(&mut self, start: u64, end: Option<u64>) -> io::Result<()> {
        let mut last_error = match self.inner.seek_range(start, end).await {
            Ok(()) => return Ok(()),
            Err(error) => error,
        };
        for delay in RANGE_RETRY_DELAYS {
            tokio::time::sleep(delay).await;
            match self.inner.seek_range(start, end).await {
                Ok(()) => return Ok(()),
                Err(error) => last_error = error,
            }
        }
        if end.is_some() {
            // Some servers/proxies reject bounded Range requests (e.g. 416/5xx);
            // retry once with an open-ended range before failing the stream.
            return self.inner.seek_range(start, None).await;
        }
        Err(last_error)
    }

    async fn reconnect(&mut self, current_position: u64) -> io::Result<()> {
        if self.seekable {
            return self.seek_range(current_position, None).await;
        }
        let mut last_error = match self.inner.reconnect(current_position).await {
            Ok(()) => return Ok(()),
            Err(error) => error,
        };
        for delay in RANGE_RETRY_DELAYS {
            tokio::time::sleep(delay).await;
            match self.inner.reconnect(current_position).await {
                Ok(()) => return Ok(()),
                Err(error) => last_error = error,
            }
        }
        Err(last_error)
    }
}
