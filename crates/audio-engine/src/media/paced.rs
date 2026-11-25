use bytes::Bytes;
use futures_core::Stream;
use std::{
    future::Future,
    io,
    pin::Pin,
    task::{Context, Poll},
    time::Duration,
};
use stream_download::source::{SourceStream, StreamOutcome};
use tokio::time::{Instant, Sleep};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Pacing {
    pub burst_bytes: u64,
    pub bytes_per_sec: u64,
}

pub(super) const ACTIVE_PACING: Pacing = Pacing {
    burst_bytes: 2 * 1024 * 1024,
    bytes_per_sec: 4 * 1024 * 1024,
};

pub(super) const PREFETCH_PACING: Pacing = Pacing {
    burst_bytes: 1024 * 1024,
    bytes_per_sec: 2 * 1024 * 1024,
};

pub(super) struct PacedStream<S> {
    inner: S,
    pacing: Pacing,
    burst_remaining: u64,
    next_allowed: Option<Instant>,
    sleep: Option<Pin<Box<Sleep>>>,
}

impl<S> PacedStream<S> {
    pub(super) fn new(inner: S, pacing: Pacing) -> Self {
        Self {
            inner,
            pacing,
            burst_remaining: pacing.burst_bytes,
            next_allowed: None,
            sleep: None,
        }
    }

    fn reset_burst(&mut self) {
        self.burst_remaining = self.pacing.burst_bytes;
        self.next_allowed = None;
        self.sleep = None;
    }

    fn record_chunk(&mut self, bytes: u64) {
        let throttled = bytes.saturating_sub(self.burst_remaining);
        self.burst_remaining = self.burst_remaining.saturating_sub(bytes);
        if throttled > 0 && self.pacing.bytes_per_sec > 0 {
            let delay = delay_for_bytes(throttled, self.pacing.bytes_per_sec);
            let now = Instant::now();
            let target = self.next_allowed.unwrap_or(now).max(now) + delay;
            self.next_allowed = Some(target);
            self.sleep = Some(Box::pin(tokio::time::sleep_until(target)));
        }
    }
}

fn delay_for_bytes(bytes: u64, bytes_per_sec: u64) -> Duration {
    let nanos = (u128::from(bytes) * 1_000_000_000) / u128::from(bytes_per_sec);
    Duration::from_nanos(nanos.min(u128::from(u64::MAX)) as u64)
}

impl<S, E> Stream for PacedStream<S>
where
    S: Stream<Item = Result<Bytes, E>> + Unpin,
{
    type Item = Result<Bytes, E>;

    fn poll_next(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let this = self.get_mut();
        if let Some(sleep) = this.sleep.as_mut() {
            if sleep.as_mut().poll(cx).is_pending() {
                return Poll::Pending;
            }
            this.sleep = None;
        }
        let poll = Pin::new(&mut this.inner).poll_next(cx);
        if let Poll::Ready(Some(Ok(chunk))) = &poll {
            this.record_chunk(chunk.len() as u64);
        }
        poll
    }
}

impl<S: SourceStream> SourceStream for PacedStream<S> {
    type Params = S::Params;
    type StreamCreationError = S::StreamCreationError;

    async fn create(params: Self::Params) -> Result<Self, Self::StreamCreationError> {
        Ok(Self::new(S::create(params).await?, ACTIVE_PACING))
    }

    fn content_length(&self) -> Option<u64> {
        self.inner.content_length()
    }

    async fn seek_range(&mut self, start: u64, end: Option<u64>) -> io::Result<()> {
        self.reset_burst();
        self.inner.seek_range(start, end).await
    }

    async fn reconnect(&mut self, current_position: u64) -> io::Result<()> {
        self.reset_burst();
        self.inner.reconnect(current_position).await
    }

    fn supports_seek(&self) -> bool {
        self.inner.supports_seek()
    }

    async fn on_finish(
        &mut self,
        result: io::Result<()>,
        outcome: StreamOutcome,
    ) -> io::Result<()> {
        self.inner.on_finish(result, outcome).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;
    use std::future::poll_fn;

    struct ChunkStream(VecDeque<Bytes>);

    impl Stream for ChunkStream {
        type Item = Result<Bytes, io::Error>;

        fn poll_next(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
            Poll::Ready(self.get_mut().0.pop_front().map(Ok))
        }
    }

    #[tokio::test]
    async fn burst_is_unthrottled_and_excess_is_paced() {
        let chunks = VecDeque::from(vec![
            Bytes::from(vec![1u8; 1024]),
            Bytes::from(vec![2u8; 1024]),
            Bytes::from(vec![3u8; 1024]),
        ]);
        let mut stream = PacedStream::new(
            ChunkStream(chunks),
            Pacing {
                burst_bytes: 1024,
                bytes_per_sec: 20 * 1024,
            },
        );
        let start = Instant::now();
        let first = poll_fn(|cx| Pin::new(&mut stream).poll_next(cx))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(first.len(), 1024);
        assert!(stream.sleep.is_none());

        let second = poll_fn(|cx| Pin::new(&mut stream).poll_next(cx))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(second.len(), 1024);
        assert!(stream.sleep.is_some());

        let third = poll_fn(|cx| Pin::new(&mut stream).poll_next(cx))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(third.len(), 1024);
        assert!(start.elapsed() >= Duration::from_millis(40));
    }

    #[tokio::test]
    async fn reset_burst_clears_pending_pacing_for_seek() {
        let mut stream = PacedStream::new(
            ChunkStream(VecDeque::new()),
            Pacing {
                burst_bytes: 512,
                bytes_per_sec: 1024,
            },
        );
        stream.record_chunk(1024);
        assert_eq!(stream.burst_remaining, 0);
        assert!(stream.sleep.is_some());

        stream.reset_burst();
        assert_eq!(stream.burst_remaining, 512);
        assert!(stream.sleep.is_none());
        assert!(stream.next_allowed.is_none());
    }
}
