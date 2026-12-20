use crate::cover_cache::sniff_image_content_type;
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::picture::PictureType;
use lofty::probe::Probe;
use lofty::tag::{Accessor, ItemKey};
use music_local_store::{LocalCover, LocalLibraryFolder, LocalTrack, LocalTrackFingerprint};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

const AUDIO_EXTENSIONS: &[&str] = &[
    "mp3", "flac", "m4a", "mp4", "aac", "ogg", "oga", "opus", "wav", "aiff", "aif", "wv", "ape",
    "wma", "alac",
];
const COVER_STEMS: &[&str] = &["cover", "folder", "front", "album"];
const COVER_EXTS: &[&str] = &["jpg", "jpeg", "png", "webp"];
const MAX_COVER_BYTES: u64 = 16 * 1024 * 1024;

pub fn short_id(prefix: &str, input: &str) -> String {
    let digest = Sha256::digest(input.as_bytes());
    let hex_str = hex::encode(digest);
    format!("{prefix}-{}", &hex_str[..20])
}

pub fn folder_id(library_id: &str, canonical_path: &str) -> String {
    short_id("fl", &format!("{library_id}\0{canonical_path}"))
}

pub fn track_id(library_id: &str, canonical_path: &str) -> String {
    short_id("tr", &format!("{library_id}\0{canonical_path}"))
}

pub fn album_id(library_id: &str, album_artist: &str, album: &str) -> String {
    short_id(
        "al",
        &format!(
            "{library_id}\0{}\0{}",
            album_artist.to_lowercase(),
            album.to_lowercase()
        ),
    )
}

pub fn artist_id(library_id: &str, artist: &str) -> String {
    short_id("ar", &format!("{library_id}\0{}", artist.to_lowercase()))
}

pub fn cover_id(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let hex_str = hex::encode(digest);
    format!("cv-{}", &hex_str[..24])
}

pub fn normalize_folder_list(library_id: &str, paths: &[String]) -> Vec<LocalLibraryFolder> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for raw in paths {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let pb = PathBuf::from(trimmed);
        let canonical = fs::canonicalize(&pb).unwrap_or(pb);
        let path_str = canonical.to_string_lossy().to_string();
        let norm_key = if cfg!(windows) {
            path_str.to_lowercase()
        } else {
            path_str.clone()
        };
        if !seen.insert(norm_key) {
            continue;
        }
        let name = canonical
            .file_name()
            .and_then(|n| n.to_str())
            .filter(|s| !s.is_empty())
            .map(String::from)
            .unwrap_or_else(|| path_str.clone());
        out.push(LocalLibraryFolder {
            id: folder_id(library_id, &path_str),
            path: path_str,
            name,
        });
    }
    out
}

pub fn is_audio_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| AUDIO_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()))
}

pub struct ScanBatch {
    pub tracks: Vec<LocalTrack>,
    pub covers: Vec<LocalCover>,
    pub seen_ids: HashSet<String>,
    pub folder_count: usize,
}

pub fn scan_library_folders(
    library_id: &str,
    folders: &[LocalLibraryFolder],
    existing: &[LocalTrackFingerprint],
    full: bool,
    on_progress: impl Fn(usize, usize),
) -> ScanBatch {
    let existing_map: HashMap<&str, &LocalTrackFingerprint> =
        existing.iter().map(|fp| (fp.id.as_str(), fp)).collect();
    let mut seen_ids = HashSet::new();
    let mut tracks = Vec::new();
    let mut covers = Vec::new();
    let mut saved_cover_ids = HashSet::new();
    let mut dir_cover_cache: HashMap<PathBuf, Option<(String, LocalCover)>> = HashMap::new();
    let mut visited_dirs = HashSet::new();
    let mut folder_count = 0usize;
    let now = now_millis();

    for folder in folders {
        let root = PathBuf::from(&folder.path);
        if !root.is_dir() {
            continue;
        }
        let mut discovered_files = Vec::new();
        walk_dir(
            &root,
            &mut visited_dirs,
            &mut folder_count,
            &mut discovered_files,
        );
        for file_path in discovered_files {
            let Ok(meta) = fs::metadata(&file_path) else {
                continue;
            };
            let canonical = fs::canonicalize(&file_path).unwrap_or_else(|_| file_path.clone());
            let path_str = canonical.to_string_lossy().to_string();
            let id = track_id(library_id, &path_str);
            seen_ids.insert(id.clone());

            let mtime_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);
            let size_bytes = meta.len() as i64;
            if !full {
                if let Some(prev) = existing_map.get(id.as_str()) {
                    if prev.mtime_ms == mtime_ms && prev.size_bytes == size_bytes {
                        on_progress(seen_ids.len(), folder_count);
                        continue;
                    }
                }
            }

            let (mut track, embedded_cover) = parse_audio_file(
                library_id, &folder.id, &root, &canonical, id, mtime_ms, size_bytes, now,
            );

            let chosen_cover = embedded_cover.or_else(|| {
                let parent = canonical.parent()?;
                if let Some(cached) = dir_cover_cache.get(parent) {
                    return cached.clone();
                }
                let loaded = read_folder_cover(parent);
                dir_cover_cache.insert(parent.to_path_buf(), loaded.clone());
                loaded
            });

            if let Some((cid, cov)) = chosen_cover {
                track.cover_id = Some(cid.clone());
                if saved_cover_ids.insert(cid) {
                    covers.push(cov);
                }
            }
            tracks.push(track);
            on_progress(seen_ids.len(), folder_count);
        }
    }

    ScanBatch {
        tracks,
        covers,
        seen_ids,
        folder_count,
    }
}

fn walk_dir(
    dir: &Path,
    visited: &mut HashSet<PathBuf>,
    folder_count: &mut usize,
    files: &mut Vec<PathBuf>,
) {
    let canonical = fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
    if !visited.insert(canonical) {
        return;
    }
    *folder_count += 1;
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut subdirs = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.starts_with('.') {
            continue;
        }
        if path.is_dir() {
            subdirs.push(path);
        } else if path.is_file() && is_audio_file(&path) {
            files.push(path);
        }
    }
    subdirs.sort();
    for sub in subdirs {
        walk_dir(&sub, visited, folder_count, files);
    }
}

#[allow(clippy::too_many_arguments)]
fn parse_audio_file(
    library_id: &str,
    root_folder_id: &str,
    root_dir: &Path,
    path: &Path,
    id: String,
    mtime_ms: i64,
    size_bytes: i64,
    now: i64,
) -> (LocalTrack, Option<(String, LocalCover)>) {
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Unknown")
        .to_string();
    let stem = path
        .file_stem()
        .and_then(|n| n.to_str())
        .unwrap_or(&file_name)
        .to_string();
    let rel_dir = path
        .parent()
        .and_then(|p| p.strip_prefix(root_dir).ok())
        .map(|p| {
            p.components()
                .map(|c| c.as_os_str().to_string_lossy().to_string())
                .collect::<Vec<_>>()
                .join("/")
        })
        .unwrap_or_default();
    let parent_name = path
        .parent()
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("Unknown Album")
        .to_string();
    let container = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());

    let mut title = stem;
    let mut album_name = parent_name;
    let mut artist_name = "Unknown Artist".to_string();
    let mut album_artist_name: Option<String> = None;
    let mut genres: Vec<String> = Vec::new();
    let mut year: Option<i64> = None;
    let mut release_date: Option<String> = None;
    let mut track_number: i64 = 0;
    let mut disc_number: i64 = 1;
    let mut disc_subtitle: Option<String> = None;
    let mut bpm: Option<i64> = None;
    let mut comment: Option<String> = None;
    let mut compilation = false;
    let mut rg_track_gain = None;
    let mut rg_track_peak = None;
    let mut rg_album_gain = None;
    let mut rg_album_peak = None;
    let mut lyrics: Option<String> = None;
    let mut embedded_cover: Option<(String, LocalCover)> = None;
    let mut duration_ms: i64 = 0;
    let mut bit_rate: i64 = 0;
    let mut sample_rate: Option<i64> = None;
    let mut bit_depth: Option<i64> = None;
    let mut channels: Option<i64> = None;
    let mut codec = container.as_ref().map(|c| c.to_ascii_uppercase());

    if let Some(probe) = Probe::open(path)
        .ok()
        .and_then(|p| p.guess_file_type().ok())
    {
        if let Ok(tagged) = probe.read() {
            let props = tagged.properties();
            duration_ms = props.duration().as_millis() as i64;
            bit_rate = props.audio_bitrate().unwrap_or(0) as i64;
            sample_rate = props.sample_rate().map(i64::from);
            bit_depth = props.bit_depth().map(i64::from);
            channels = props.channels().map(i64::from);
            codec = Some(format!("{:?}", tagged.file_type()).to_ascii_uppercase());

            if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
                if let Some(v) = tag.title().filter(|s| !s.trim().is_empty()) {
                    title = v.trim().to_string();
                }
                if let Some(v) = tag.album().filter(|s| !s.trim().is_empty()) {
                    album_name = v.trim().to_string();
                }
                if let Some(v) = tag.artist().filter(|s| !s.trim().is_empty()) {
                    artist_name = v.trim().to_string();
                }
                if let Some(v) = tag
                    .get_string(ItemKey::AlbumArtist)
                    .filter(|s| !s.trim().is_empty())
                {
                    album_artist_name = Some(v.trim().to_string());
                }
                for item in tag.items() {
                    let Some(text) = item.value().text().map(str::trim).filter(|s| !s.is_empty())
                    else {
                        continue;
                    };
                    match item.key() {
                        ItemKey::Genre => {
                            for part in text.split([';', '/']) {
                                let g = part.trim();
                                if !g.is_empty()
                                    && !genres.iter().any(|x| x.eq_ignore_ascii_case(g))
                                {
                                    genres.push(g.to_string());
                                }
                            }
                        }
                        ItemKey::Year | ItemKey::RecordingDate | ItemKey::OriginalReleaseDate => {
                            if release_date.is_none() {
                                release_date = Some(text.to_string());
                            }
                            if year.is_none() {
                                year = parse_year(text);
                            }
                        }
                        ItemKey::SetSubtitle => disc_subtitle = Some(text.to_string()),
                        ItemKey::Bpm | ItemKey::IntegerBpm => {
                            bpm = text.parse::<f64>().ok().map(|v| v.round() as i64)
                        }
                        ItemKey::Comment => comment = Some(text.to_string()),
                        ItemKey::FlagCompilation => {
                            compilation = text == "1" || text.eq_ignore_ascii_case("true")
                        }
                        ItemKey::ReplayGainTrackGain => rg_track_gain = parse_rg_db(text),
                        ItemKey::ReplayGainTrackPeak => rg_track_peak = text.parse::<f64>().ok(),
                        ItemKey::ReplayGainAlbumGain => rg_album_gain = parse_rg_db(text),
                        ItemKey::ReplayGainAlbumPeak => rg_album_peak = text.parse::<f64>().ok(),
                        ItemKey::Lyrics | ItemKey::UnsyncLyrics if lyrics.is_none() => {
                            lyrics = Some(text.to_string());
                        }
                        _ => {}
                    }
                }
                track_number = tag.track().unwrap_or(0) as i64;
                disc_number = tag.disk().unwrap_or(1).max(1) as i64;
                if year.is_none() {
                    year = tag.date().map(|d| i64::from(d.year));
                }
                if let Some(pic) = tag
                    .pictures()
                    .iter()
                    .find(|p| p.pic_type() == PictureType::CoverFront)
                    .or_else(|| tag.pictures().first())
                {
                    let data = pic.data();
                    if !data.is_empty() && (data.len() as u64) <= MAX_COVER_BYTES {
                        let mime = pic
                            .mime_type()
                            .map(|m| m.as_str().to_string())
                            .or_else(|| sniff_image_content_type(data).map(String::from))
                            .unwrap_or_else(|| "image/jpeg".into());
                        let cid = cover_id(data);
                        embedded_cover = Some((
                            cid.clone(),
                            LocalCover {
                                cover_id: cid,
                                mime_type: mime,
                                data: data.to_vec(),
                            },
                        ));
                    }
                }
            }
        }
    }

    if duration_ms == 0 && container.as_deref() == Some("wav") {
        if let Some((dur, sr, ch, bd, br)) = probe_wav_header(path) {
            duration_ms = dur;
            sample_rate = sample_rate.or(Some(sr));
            channels = channels.or(Some(ch));
            bit_depth = bit_depth.or(Some(bd));
            if bit_rate == 0 {
                bit_rate = br;
            }
        }
    }

    let final_album_artist = album_artist_name.unwrap_or_else(|| artist_name.clone());
    let first_genre = genres.first().cloned();
    let track = LocalTrack {
        id,
        library_id: library_id.to_string(),
        folder_id: root_folder_id.to_string(),
        path: path.to_string_lossy().to_string(),
        rel_dir,
        file_name,
        mtime_ms,
        size_bytes,
        sort_title: title.clone(),
        title,
        album_id: album_id(library_id, &final_album_artist, &album_name),
        album_sort_name: album_name.clone(),
        album_name,
        artist_id: artist_id(library_id, &artist_name),
        artist_name,
        album_artist_id: artist_id(library_id, &final_album_artist),
        album_artist_name: final_album_artist,
        genre: first_genre,
        genres,
        year,
        release_date,
        track_number,
        disc_number,
        disc_subtitle,
        duration_ms,
        bit_rate,
        sample_rate,
        bit_depth,
        channels,
        codec,
        container,
        bpm,
        comment,
        compilation,
        rg_track_gain,
        rg_track_peak,
        rg_album_gain,
        rg_album_peak,
        lyrics,
        cover_id: None,
        created_at: now,
        updated_at: now,
        favorite: false,
        starred_at: None,
        rating: None,
        rated_at: None,
        play_count: 0,
        last_played_at: None,
    };
    (track, embedded_cover)
}

fn read_folder_cover(dir: &Path) -> Option<(String, LocalCover)> {
    let entries = fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        if !COVER_STEMS.contains(&stem.as_str()) || !COVER_EXTS.contains(&ext.as_str()) {
            continue;
        }
        let meta = fs::metadata(&path).ok()?;
        if meta.len() == 0 || meta.len() > MAX_COVER_BYTES {
            continue;
        }
        let data = fs::read(&path).ok()?;
        let mime = sniff_image_content_type(&data)
            .map(String::from)
            .unwrap_or_else(|| match ext.as_str() {
                "png" => "image/png".into(),
                "webp" => "image/webp".into(),
                _ => "image/jpeg".into(),
            });
        let cid = cover_id(&data);
        return Some((
            cid.clone(),
            LocalCover {
                cover_id: cid,
                mime_type: mime,
                data,
            },
        ));
    }
    None
}

fn probe_wav_header(path: &Path) -> Option<(i64, i64, i64, i64, i64)> {
    use std::io::Read;
    let mut file = fs::File::open(path).ok()?;
    let mut hdr = [0u8; 44];
    file.read_exact(&mut hdr).ok()?;
    if &hdr[0..4] != b"RIFF" || &hdr[8..12] != b"WAVE" {
        return None;
    }
    let ch = u16::from_le_bytes([hdr[22], hdr[23]]) as i64;
    let sr = u32::from_le_bytes([hdr[24], hdr[25], hdr[26], hdr[27]]) as i64;
    let byte_rate = u32::from_le_bytes([hdr[28], hdr[29], hdr[30], hdr[31]]) as i64;
    let bd = u16::from_le_bytes([hdr[34], hdr[35]]) as i64;
    let file_len = fs::metadata(path).ok()?.len() as i64;
    if byte_rate <= 0 || sr <= 0 || file_len <= 44 {
        return None;
    }
    let data_bytes = (file_len - 44).max(0);
    let dur_ms = (data_bytes * 1000) / byte_rate;
    let kbps = (byte_rate * 8) / 1000;
    Some((dur_ms, sr, ch, bd, kbps))
}

fn parse_year(raw: &str) -> Option<i64> {
    let digits: String = raw.chars().take(4).collect();
    if digits.len() == 4 && digits.bytes().all(|b| b.is_ascii_digit()) {
        digits.parse::<i64>().ok()
    } else {
        None
    }
}

fn parse_rg_db(raw: &str) -> Option<f64> {
    raw.split_whitespace().next()?.parse::<f64>().ok()
}

fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}
