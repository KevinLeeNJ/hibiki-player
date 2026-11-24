mod compatibility;

use crate::{decoder::DecoderStream, model::AudioError};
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
    storage::{adaptive::AdaptiveStorageProvider, temp::TempStorageProvider},
    Settings, StreamDownload,
};
use symphonia::core::io::MediaSource;
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;

const RESUME_RETRY_WINDOW: Duration = Duration::from_secs(15);
const RESUME_RETRY_INTERVAL: Duration = Duration::from_millis(500);
const RESUME_CONNECT_TIMEOUT: Duration = Duration::from_secs(4);

#[derive(Clone, Copy)]
pub(crate) enum MediaConnection {
    Initial,
    Recovering,
}

type Storage = AdaptiveStorageProvider<TempStorageProvider, TempStorageProvider>;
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
        if stream
            .content_length()
            .is_some_and(|size| size > 512 * 1024 * 1024)
        {
            return Err(AudioError(
                "Audio stream exceeds the 512 MiB cache budget".into(),
            ));
        }
        let storage = Storage::new(
            TempStorageProvider::new(),
            NonZeroUsize::new(8 * 1024 * 1024).expect("nonzero"),
        );
        let settings = Settings::default()
            .prefetch_bytes(64 * 1024)
            .retry_timeout(Duration::from_secs(5))
            .on_progress(|_, state, cancel| {
                if state.current_position > 512 * 1024 * 1024 {
                    cancel.cancel();
                }
            });
        let reader = StreamDownload::from_stream(stream, storage, settings)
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
            drain(&mut self, cancel)?;
        }
        DecoderStream::open(Box::new(self), start)
    }
}

fn drain(media: &mut NetworkMedia, cancel: &CancellationToken) -> Result<(), AudioError> {
    let mut buffer = vec![0u8; 128 * 1024];
    while !cancel.is_cancelled() {
        match media.read(&mut buffer) {
            Ok(0) => {
                media
                    .seek(SeekFrom::Start(0))
                    .map_err(|error| AudioError(format!("Prefetch rewind failed: {error}")))?;
                return Ok(());
            }
            Ok(_) => {}
            Err(error) => return Err(AudioError(format!("Prefetch read failed: {error}"))),
        }
    }
    Err(AudioError("Cancelled".into()))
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
