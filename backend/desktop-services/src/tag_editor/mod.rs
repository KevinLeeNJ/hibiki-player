mod io;
mod keys;
mod model;

pub use io::{image_mime_from_path, read_local_image};
pub use model::{
    ArtworkOp, BatchFileError, FileArtworkData, ReadLocalImageResult, ReadSongMetadataBatchResult,
    TagValue, WriteSongTagsBatchResult,
};

use std::collections::{BTreeSet, HashMap};
use std::fs::OpenOptions;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

pub fn read_files_metadata_batch(
    file_paths: &[String],
    cancel: &AtomicBool,
    mut on_progress: impl FnMut(usize, usize),
) -> ReadSongMetadataBatchResult {
    let total = file_paths.len();
    let mut failed = Vec::new();
    let mut multi_value_keys = BTreeSet::new();
    let mut tag_summary: HashMap<String, Option<TagValue>> = HashMap::new();
    let mut file_tags: HashMap<String, HashMap<String, TagValue>> = HashMap::new();
    let mut file_artwork: HashMap<String, FileArtworkData> = HashMap::new();
    let mut artwork_kind = "none".to_string();
    let mut artwork_size: Option<usize> = None;
    let mut artwork_data: Option<String> = None;
    let mut artwork_mime: Option<String> = None;
    let mut read_count = 0usize;

    for (idx, file_path) in file_paths.iter().enumerate() {
        if cancel.load(Ordering::Relaxed) {
            return ReadSongMetadataBatchResult {
                artwork_data: None,
                artwork_kind: "none".into(),
                artwork_mime_type: None,
                error: None,
                failed_files: None,
                file_artwork: None,
                file_tags: None,
                multi_value_keys: None,
                read_count: None,
                success: false,
                tag_summary: None,
                total_count: None,
            };
        }
        match io::read_single_file(Path::new(file_path)) {
            Ok((tags, art)) => {
                for (k, v) in &tags {
                    if matches!(v, TagValue::Multiple(_)) {
                        multi_value_keys.insert(k.clone());
                    }
                }
                let pic_size = art.as_ref().map(|a| a.data.len());
                if let Some(a) = art {
                    if read_count == 0 {
                        artwork_data = Some(a.data.clone());
                        artwork_mime = Some(a.mime_type.clone());
                    }
                    file_artwork.insert(file_path.clone(), a);
                }
                merge_into_summary(
                    read_count,
                    &tags,
                    pic_size,
                    &mut tag_summary,
                    &mut artwork_kind,
                    &mut artwork_size,
                );
                file_tags.insert(file_path.clone(), tags);
                read_count += 1;
            }
            Err(err) => failed.push(BatchFileError {
                code: None,
                error: err.to_string(),
                path: file_path.clone(),
            }),
        }
        on_progress(idx + 1, total);
    }

    if read_count == 0 {
        return ReadSongMetadataBatchResult {
            artwork_data: None,
            artwork_kind: "none".into(),
            artwork_mime_type: None,
            error: Some(
                failed
                    .first()
                    .map(|f| f.error.clone())
                    .unwrap_or_else(|| "No readable audio files in selection".into()),
            ),
            failed_files: Some(failed),
            file_artwork: None,
            file_tags: None,
            multi_value_keys: None,
            read_count: Some(0),
            success: false,
            tag_summary: None,
            total_count: Some(total),
        };
    }

    ReadSongMetadataBatchResult {
        artwork_data,
        artwork_kind,
        artwork_mime_type: artwork_mime,
        error: None,
        failed_files: if failed.is_empty() {
            None
        } else {
            Some(failed)
        },
        file_artwork: Some(file_artwork),
        file_tags: Some(file_tags),
        multi_value_keys: Some(multi_value_keys.into_iter().collect()),
        read_count: Some(read_count),
        success: true,
        tag_summary: Some(tag_summary),
        total_count: Some(total),
    }
}

fn merge_into_summary(
    read_count: usize,
    tags: &HashMap<String, TagValue>,
    pic_size: Option<usize>,
    summary: &mut HashMap<String, Option<TagValue>>,
    artwork_kind: &mut String,
    artwork_size: &mut Option<usize>,
) {
    if read_count == 0 {
        for (k, v) in tags {
            summary.insert(k.clone(), Some(v.clone()));
        }
        *artwork_kind = if pic_size.is_some() { "common" } else { "none" }.into();
        *artwork_size = pic_size;
        return;
    }
    let existing_keys: Vec<String> = summary.keys().cloned().collect();
    for k in existing_keys {
        if let Some(Some(prev)) = summary.get(&k) {
            if tags.get(&k) != Some(prev) {
                summary.insert(k, None);
            }
        }
    }
    for k in tags.keys() {
        summary.entry(k.clone()).or_insert(None);
    }
    if artwork_kind != "mixed"
        && (pic_size.is_some() != (artwork_kind == "common") || pic_size != *artwork_size)
    {
        *artwork_kind = "mixed".into();
    }
}

pub fn write_files_tags(
    file_paths: &[String],
    edits: &HashMap<String, TagValue>,
    removed: &[String],
    artwork_op: Option<&ArtworkOp>,
    mut on_progress: impl FnMut(usize, usize),
) -> WriteSongTagsBatchResult {
    let mut failed = Vec::new();
    let mut writable = Vec::new();
    for file_path in file_paths {
        match OpenOptions::new().read(true).write(true).open(file_path) {
            Ok(_) => writable.push(file_path.clone()),
            Err(err) => failed.push(BatchFileError {
                code: err.raw_os_error().map(|c| c.to_string()),
                error: err.to_string(),
                path: file_path.clone(),
            }),
        }
    }
    if writable.is_empty() {
        return WriteSongTagsBatchResult {
            error: failed.first().map(|f| f.error.clone()),
            failed_files: Some(failed),
            success: false,
        };
    }
    if edits.is_empty() && removed.is_empty() && artwork_op.is_none() {
        let success = failed.is_empty();
        return WriteSongTagsBatchResult {
            error: failed.first().map(|f| f.error.clone()),
            failed_files: if success { None } else { Some(failed) },
            success,
        };
    }
    let total = writable.len();
    for (idx, file_path) in writable.iter().enumerate() {
        if let Err(err) = io::write_single_file(Path::new(file_path), edits, removed, artwork_op) {
            failed.push(BatchFileError {
                code: None,
                error: err.to_string(),
                path: file_path.clone(),
            });
        }
        on_progress(idx + 1, total);
    }
    let success = failed.is_empty();
    WriteSongTagsBatchResult {
        error: failed.first().map(|f| f.error.clone()),
        failed_files: if success { None } else { Some(failed) },
        success,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn create_minimal_wav(path: &Path) {
        let mut wav = Vec::new();
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&40u32.to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&44100u32.to_le_bytes());
        wav.extend_from_slice(&88200u32.to_le_bytes());
        wav.extend_from_slice(&2u16.to_le_bytes());
        wav.extend_from_slice(&16u16.to_le_bytes());
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&4u32.to_le_bytes());
        wav.extend_from_slice(&[0u8; 4]);
        std::fs::write(path, wav).unwrap();
    }

    #[test]
    fn reads_and_writes_tags_and_validates_local_images() {
        let dir = tempfile::tempdir().unwrap();
        let wav_path = dir.path().join("track.wav");
        create_minimal_wav(&wav_path);

        let mut edits = HashMap::new();
        edits.insert("title".into(), TagValue::Single("Hibiki Song".into()));
        edits.insert("artist".into(), TagValue::Single("Test Artist".into()));
        let paths = vec![wav_path.to_string_lossy().into_owned()];
        let write_res = write_files_tags(&paths, &edits, &[], None, |_, _| {});
        assert!(write_res.success, "{write_res:?}");

        let cancel = AtomicBool::new(false);
        let read_res = read_files_metadata_batch(&paths, &cancel, |_, _| {});
        assert!(read_res.success);
        let summary = read_res.tag_summary.unwrap();
        assert_eq!(
            summary.get("title"),
            Some(&Some(TagValue::Single("Hibiki Song".into())))
        );
        assert_eq!(
            summary.get("artist"),
            Some(&Some(TagValue::Single("Test Artist".into())))
        );

        let bad_img = dir.path().join("note.txt");
        std::fs::write(&bad_img, b"nope").unwrap();
        assert!(read_local_image(&bad_img).is_err());

        let png = dir.path().join("cover.png");
        std::fs::write(&png, b"\x89PNG\r\n\x1a\n").unwrap();
        let (b64, mime) = read_local_image(&png).unwrap();
        assert_eq!(mime, "image/png");
        assert!(!b64.is_empty());
    }
}
