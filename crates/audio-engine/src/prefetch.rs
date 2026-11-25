use crate::{
    decoder::DecoderStream,
    media::{MediaConnection, NetworkMedia},
    model::Track,
};
use std::sync::mpsc::Sender;
use tokio_util::sync::CancellationToken;

pub struct PreparedNext {
    pub track: Track,
    pub decoder: DecoderStream,
}

pub enum NextMessage {
    Prepared { sequence: u64, next: PreparedNext },
    Cancel { sequence: u64 },
}

pub fn spawn(
    runtime: &tokio::runtime::Runtime,
    track: Track,
    cancel: CancellationToken,
    nexts: Sender<NextMessage>,
    sequence: u64,
) {
    runtime.spawn(async move {
        let media =
            match NetworkMedia::open(&track.url, cancel.clone(), MediaConnection::Prefetch).await {
                Ok(media) => media,
                Err(error) => return eprintln!("Audio prefetch failed: {error}"),
            };
        let prepared = tokio::task::spawn_blocking(move || {
            let decoder = media.open_decoder(0.0, &cancel, true)?;
            Ok::<_, crate::model::AudioError>(PreparedNext { track, decoder })
        })
        .await;
        match prepared {
            Ok(Ok(next)) => {
                let _ = nexts.send(NextMessage::Prepared { sequence, next });
            }
            Ok(Err(error)) => eprintln!("Audio prefetch failed: {error}"),
            Err(error) => eprintln!("Audio prefetch task failed: {error}"),
        }
    });
}
