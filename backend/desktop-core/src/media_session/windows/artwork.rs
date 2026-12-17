use base64::{engine::general_purpose::STANDARD, Engine};
use windows::{
    Media::SystemMediaTransportControlsDisplayUpdater,
    Storage::Streams::{DataWriter, InMemoryRandomAccessStream, RandomAccessStreamReference},
};

pub(super) fn set_thumbnail(
    display: &SystemMediaTransportControlsDisplayUpdater,
    encoded: &str,
) -> Result<(), Box<dyn std::error::Error>> {
    let bytes = STANDARD.decode(encoded)?;
    if !bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return Err("Expected JPEG media artwork".into());
    }
    let stream = InMemoryRandomAccessStream::new()?;
    let writer = DataWriter::CreateDataWriter(&stream)?;
    writer.WriteBytes(&bytes)?;
    writer.StoreAsync()?.join()?;
    writer.DetachStream()?;
    stream.Seek(0)?;
    let thumbnail = RandomAccessStreamReference::CreateFromStream(&stream)?;
    display.SetThumbnail(&thumbnail)?;
    Ok(())
}
