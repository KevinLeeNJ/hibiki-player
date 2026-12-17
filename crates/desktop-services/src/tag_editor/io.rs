use super::keys::{item_key_to_property_key, property_key_to_item_key};
use super::{ArtworkOp, FileArtworkData, TagValue};
use crate::error::{ServiceError, ServiceResult};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use lofty::config::WriteOptions;
use lofty::file::TaggedFileExt;
use lofty::picture::{MimeType, Picture, PictureType};
use lofty::probe::Probe;
use lofty::tag::{ItemKey, ItemValue, Tag, TagExt, TagItem};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;

const ALLOWED_IMAGE_EXTS: &[&str] = &["avif", "bmp", "gif", "jpeg", "jpg", "png", "webp"];
const MAX_LOCAL_IMAGE_BYTES: u64 = 25 * 1024 * 1024;

pub fn image_mime_from_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        _ => "image/jpeg",
    }
}

pub fn read_local_image(file_path: &Path) -> ServiceResult<(String, String)> {
    let ext = file_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if !ALLOWED_IMAGE_EXTS.contains(&ext.as_str()) {
        let shown = if ext.is_empty() {
            "(none)".to_string()
        } else {
            format!(".{ext}")
        };
        return Err(ServiceError::InvalidRequest(format!(
            "Unsupported image extension: {shown}"
        )));
    }
    let meta = std::fs::metadata(file_path)?;
    if !meta.is_file() {
        return Err(ServiceError::InvalidRequest(
            "Image path is not a regular file".into(),
        ));
    }
    if meta.len() > MAX_LOCAL_IMAGE_BYTES {
        return Err(ServiceError::InvalidRequest(
            "Image file exceeds maximum allowed size (25 MiB)".into(),
        ));
    }
    let bytes = std::fs::read(file_path)?;
    Ok((
        BASE64.encode(bytes),
        image_mime_from_path(file_path).to_string(),
    ))
}

pub(super) fn read_single_file(
    path: &Path,
) -> ServiceResult<(HashMap<String, TagValue>, Option<FileArtworkData>)> {
    let tagged = Probe::open(path)
        .map_err(|e| ServiceError::Other(e.to_string()))?
        .guess_file_type()
        .map_err(|e| ServiceError::Other(e.to_string()))?
        .read()
        .map_err(|e| ServiceError::Other(e.to_string()))?;

    let mut grouped: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut artwork: Option<FileArtworkData> = None;

    if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
        for item in tag.items() {
            let Some(text) = item.value().text() else {
                continue;
            };
            if text.is_empty() {
                continue;
            }
            let key = item_key_to_property_key(item.key());
            grouped.entry(key).or_default().push(text.to_string());
        }
        let pic = tag
            .pictures()
            .iter()
            .find(|p| p.pic_type() == PictureType::CoverFront)
            .or_else(|| tag.pictures().first());
        if let Some(p) = pic {
            let mime = p
                .mime_type()
                .map(|m| m.as_str().to_string())
                .unwrap_or_else(|| "image/jpeg".into());
            artwork = Some(FileArtworkData {
                data: BASE64.encode(p.data()),
                mime_type: mime,
            });
        }
    }

    let mut tags = HashMap::new();
    for (k, mut vals) in grouped {
        if k == "lyrics" && vals.len() > 1 {
            tags.insert(k, TagValue::Single(vals.join("\n\n")));
        } else if vals.len() == 1 {
            tags.insert(k, TagValue::Single(vals.remove(0)));
        } else if !vals.is_empty() {
            tags.insert(k, TagValue::Multiple(vals));
        }
    }
    Ok((tags, artwork))
}

pub(super) fn write_single_file(
    path: &Path,
    edits: &HashMap<String, TagValue>,
    removed: &[String],
    artwork_op: Option<&ArtworkOp>,
) -> ServiceResult<()> {
    let mut tagged = Probe::open(path)
        .map_err(|e| ServiceError::Other(e.to_string()))?
        .guess_file_type()
        .map_err(|e| ServiceError::Other(e.to_string()))?
        .read()
        .map_err(|e| ServiceError::Other(e.to_string()))?;

    let tag_type = tagged.primary_tag_type();
    if tagged.primary_tag().is_none() {
        tagged.insert_tag(Tag::new(tag_type));
    }
    let tag = tagged
        .primary_tag_mut()
        .ok_or_else(|| ServiceError::Other("Unable to create audio tag".into()))?;

    for key in removed {
        if let Some(item_key) = property_key_to_item_key(key, tag_type) {
            tag.remove_key(item_key);
        }
        if key == "lyrics" {
            tag.remove_key(ItemKey::Lyrics);
        }
    }
    for (key, value) in edits {
        let Some(item_key) = property_key_to_item_key(key, tag_type) else {
            continue;
        };
        tag.remove_key(item_key);
        if key == "lyrics" {
            tag.remove_key(ItemKey::Lyrics);
            let joined = value.as_vec().join("\n\n");
            tag.push(TagItem::new(ItemKey::UnsyncLyrics, ItemValue::Text(joined)));
        } else {
            for val in value.as_vec() {
                tag.push(TagItem::new(item_key, ItemValue::Text(val)));
            }
        }
    }
    if let Some(op) = artwork_op {
        while !tag.pictures().is_empty() {
            tag.remove_picture(0);
        }
        if let ArtworkOp::Set { bytes, mime_type } = op {
            let pic = Picture::unchecked(bytes.clone())
                .pic_type(PictureType::CoverFront)
                .mime_type(MimeType::from_str(mime_type))
                .build();
            tag.push_picture(pic);
        }
    }
    tag.save_to_path(path, WriteOptions::default())
        .map_err(|e| ServiceError::Other(e.to_string()))?;
    Ok(())
}
