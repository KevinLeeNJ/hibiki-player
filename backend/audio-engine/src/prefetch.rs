use crate::{
    decoder::DecoderStream,
    media::{DownloadGate, HttpClient, MediaConnection, NetworkMedia},
    model::Track,
};
use std::sync::{atomic::AtomicBool, mpsc::Sender, Arc};
use tokio_util::sync::CancellationToken;

pub struct PreparedNext {
    pub track: Track,
    pub decoder: DecoderStream,
    pub preview: Option<crate::waveform::PreviewSource>,
    pub waveform: Option<crate::waveform::WaveformCollector>,
    pub fully_buffered: Arc<AtomicBool>,
}

pub enum NextMessage {
    Prepared {
        sequence: u64,
        next: Box<PreparedNext>,
    },
    Cancel {
        sequence: u64,
    },
}

pub fn spawn(
    runtime: &tokio::runtime::Runtime,
    track: Track,
    cancel: CancellationToken,
    http_client: HttpClient,
    active_download: Arc<DownloadGate>,
    nexts: Sender<NextMessage>,
    sequence: u64,
) {
    runtime.spawn(async move {
        if !active_download.wait(&cancel).await {
            return;
        }
        let media = match NetworkMedia::open(
            &track.url,
            cancel.clone(),
            MediaConnection::Prefetch,
            &http_client,
            None,
        )
        .await
        {
            Ok(media) => media,
            Err(error) => return eprintln!("Audio prefetch failed: {error}"),
        };
        let fully_buffered = media.fully_buffered_flag();
        let prepared = tokio::task::spawn_blocking(move || {
            let preview = media.preview_source(track.waveform_preview);
            let decoder = media.open_decoder(0.0, &cancel, true)?;
            Ok::<_, crate::model::AudioError>(PreparedNext {
                track,
                decoder,
                preview,
                waveform: None,
                fully_buffered,
            })
        })
        .await;
        match prepared {
            Ok(Ok(next)) => {
                let _ = nexts.send(NextMessage::Prepared {
                    sequence,
                    next: Box::new(next),
                });
            }
            Ok(Err(error)) => eprintln!("Audio prefetch failed: {error}"),
            Err(error) => eprintln!("Audio prefetch task failed: {error}"),
        }
    });
}
