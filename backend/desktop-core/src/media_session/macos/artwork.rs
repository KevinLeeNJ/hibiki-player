use base64::{engine::general_purpose::STANDARD, Engine};
use block2::RcBlock;
use objc2::{rc::Retained, AnyThread};
use objc2_app_kit::NSImage;
use objc2_core_foundation::CGSize;
use objc2_foundation::NSData;
use objc2_media_player::MPMediaItemArtwork;
use std::ptr::NonNull;

pub(super) fn decode_jpeg(encoded: &str) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let bytes = STANDARD.decode(encoded)?;
    if !bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return Err("Expected JPEG media artwork".into());
    }
    Ok(bytes)
}

pub(super) fn build_artwork(
    encoded: &str,
) -> Result<Retained<MPMediaItemArtwork>, Box<dyn std::error::Error>> {
    let bytes = decode_jpeg(encoded)?;
    let data = NSData::with_bytes(&bytes);
    let image = NSImage::initWithData(NSImage::alloc(), &data)
        .ok_or("Failed to decode NSImage from artwork")?;
    let size = image.size();
    let handler = RcBlock::new(move |_requested: CGSize| -> NonNull<NSImage> {
        let retained = image.clone();
        NonNull::new(Retained::autorelease_ptr(retained)).expect("non-null NSImage")
    });
    let artwork = unsafe {
        MPMediaItemArtwork::initWithBoundsSize_requestHandler(
            MPMediaItemArtwork::alloc(),
            size,
            &handler,
        )
    };
    Ok(artwork)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_non_jpeg_artwork_bytes() {
        let png = STANDARD.encode([0x89, 0x50, 0x4e, 0x47]);
        assert!(decode_jpeg(&png).is_err());

        let jpeg = STANDARD.encode([0xff, 0xd8, 0xff, 0xe0]);
        assert_eq!(decode_jpeg(&jpeg).expect("valid jpeg").len(), 4);
    }
}
