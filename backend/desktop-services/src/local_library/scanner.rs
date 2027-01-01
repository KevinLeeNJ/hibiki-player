use crate::cover_cache::sniff_image_content_type;
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::picture::PictureType;
use lofty::probe::Probe;
use lofty::tag::{Accessor, ItemKey};
use music_local_store::{
    LocalCover, LocalDirCacheEntry, LocalLibraryFolder, LocalTrack, LocalTrackFingerprint,
};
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
    music_local_store::local_artist_id(library_id, artist)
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

pub fn is_cover_image_file(path: &Path) -> bool {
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
    COVER_STEMS.contains(&stem.as_str()) && COVER_EXTS.contains(&ext.as_str())
}

pub struct ScanBatch {
    pub tracks: Vec<LocalTrack>,
    pub covers: Vec<LocalCover>,
    pub seen_ids: HashSet<String>,
    pub folder_count: usize,
    pub dir_entries: Vec<LocalDirCacheEntry>,
    pub dirs_changed: bool,
}

struct DiscoveredAudio {
    path: PathBuf,
    mtime_ms: i64,
    size_bytes: i64,
}

fn metadata_mtime_ms(meta: &fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn dirs_match_cache(cached: &[LocalDirCacheEntry], next: &[LocalDirCacheEntry]) -> bool {
    if cached.len() != next.len() {
        return false;
    }
    let prev: HashMap<&str, (&str, i64, i64)> = cached
        .iter()
        .map(|e| {
            (
                e.dir_path.as_str(),
                (e.folder_id.as_str(), e.mtime_ms, e.file_count),
            )
        })
        .collect();
    next.iter().all(|e| {
        prev.get(e.dir_path.as_str()) == Some(&(e.folder_id.as_str(), e.mtime_ms, e.file_count))
    })
}

pub fn scan_library_folders(
    library_id: &str,
    folders: &[LocalLibraryFolder],
    existing: &[LocalTrackFingerprint],
    cached_dirs: &[LocalDirCacheEntry],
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
    let mut dir_entries = Vec::new();
    let mut folder_count = 0usize;
    let now = now_millis();

    let cached_dir_mtimes: HashMap<&str, i64> = cached_dirs
        .iter()
        .map(|e| (e.dir_path.as_str(), e.mtime_ms))
        .collect();
    let mut changed_cover_dirs = HashSet::new();

    for folder in folders {
        let raw_root = PathBuf::from(&folder.path);
        if !raw_root.is_dir() {
            continue;
        }
        // Canonicalize the root once rather than every file during traversal.
        let root = fs::canonicalize(&raw_root).unwrap_or(raw_root);
        let mut discovered_files = Vec::new();
        let dir_start = dir_entries.len();
        walk_dir(
            &folder.id,
            &root,
            &mut visited_dirs,
            &mut folder_count,
            &mut discovered_files,
            &mut dir_entries,
            now,
        );
        for entry in &dir_entries[dir_start..] {
            if cached_dir_mtimes
                .get(entry.dir_path.as_str())
                .is_some_and(|prev| *prev != entry.mtime_ms)
            {
                changed_cover_dirs.insert(PathBuf::from(&entry.dir_path));
            }
        }
        for item in discovered_files {
            let path_str = item.path.to_string_lossy().to_string();
            let id = track_id(library_id, &path_str);
            seen_ids.insert(id.clone());
            let cover_dir_dirty = item
                .path
                .parent()
                .is_some_and(|p| changed_cover_dirs.contains(p));

            if !full && !cover_dir_dirty {
                if let Some(prev) = existing_map.get(id.as_str()) {
                    if prev.mtime_ms == item.mtime_ms && prev.size_bytes == item.size_bytes {
                        on_progress(seen_ids.len(), folder_count);
                        continue;
                    }
                }
            }

            let (mut track, embedded_cover) = parse_audio_file(
                library_id,
                &folder.id,
                &root,
                &item.path,
                id,
                item.mtime_ms,
                item.size_bytes,
                now,
            );

            let chosen_cover = embedded_cover.or_else(|| {
                let parent = item.path.parent()?;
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

    let dirs_changed = full || !dirs_match_cache(cached_dirs, &dir_entries);
    ScanBatch {
        tracks,
        covers,
        seen_ids,
        folder_count,
        dir_entries,
        dirs_changed,
    }
}

fn walk_dir(
    folder_id: &str,
    dir: &Path,
    visited: &mut HashSet<PathBuf>,
    folder_count: &mut usize,
    files: &mut Vec<DiscoveredAudio>,
    dir_entries: &mut Vec<LocalDirCacheEntry>,
    now: i64,
) {
    if !visited.insert(dir.to_path_buf()) {
        return;
    }
    *folder_count += 1;
    let dir_mtime = fs::metadata(dir)
        .map(|m| metadata_mtime_ms(&m))
        .unwrap_or(0);
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut subdirs = Vec::new();
    let mut audio_count = 0i64;
    let mut max_cover_mtime = 0i64;
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.starts_with('.') {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.is_dir() {
            subdirs.push(path);
        } else if meta.is_file() {
            if is_audio_file(&path) {
                audio_count += 1;
                files.push(DiscoveredAudio {
                    path,
                    mtime_ms: metadata_mtime_ms(&meta),
                    size_bytes: meta.len() as i64,
                });
            } else if is_cover_image_file(&path) {
                max_cover_mtime = max_cover_mtime.max(metadata_mtime_ms(&meta));
            }
        }
    }
    dir_entries.push(LocalDirCacheEntry {
        folder_id: folder_id.to_string(),
        dir_path: dir.to_string_lossy().to_string(),
        mtime_ms: dir_mtime.max(max_cover_mtime),
        file_count: audio_count,
        scanned_at: now,
    });
    subdirs.sort();
    for sub in subdirs {
        walk_dir(
            folder_id,
            &sub,
            visited,
            folder_count,
            files,
            dir_entries,
            now,
        );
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
    let mut artist_parts: Vec<String> = Vec::new();
    let mut album_artist_parts: Vec<String> = Vec::new();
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
                    title = repair_id3_mojibake(v.trim());
                }
                if let Some(v) = tag.album().filter(|s| !s.trim().is_empty()) {
                    album_name = repair_id3_mojibake(v.trim());
                }
                if let Some(v) = tag.artist().filter(|s| !s.trim().is_empty()) {
                    artist_name = repair_id3_mojibake(v.trim());
                }
                if let Some(v) = tag
                    .get_string(ItemKey::AlbumArtist)
                    .filter(|s| !s.trim().is_empty())
                {
                    album_artist_name = Some(repair_id3_mojibake(v.trim()));
                }
                for item in tag.items() {
                    let Some(text) = item.value().text().map(str::trim).filter(|s| !s.is_empty())
                    else {
                        continue;
                    };
                    match item.key() {
                        ItemKey::TrackArtist => {
                            let repaired = repair_id3_mojibake(text);
                            push_split_artist(&mut artist_parts, &repaired);
                        }
                        ItemKey::AlbumArtist => {
                            let repaired = repair_id3_mojibake(text);
                            push_split_artist(&mut album_artist_parts, &repaired);
                        }
                        ItemKey::Genre => {
                            let repaired = repair_id3_mojibake(text);
                            for part in crate::streaming::genres::split_genre_string(&repaired) {
                                let Some(g) = crate::streaming::genres::normalize_genre(&part)
                                else {
                                    continue;
                                };
                                if !genres.iter().any(|x| x.eq_ignore_ascii_case(&g)) {
                                    genres.push(g);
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
                        ItemKey::SetSubtitle => disc_subtitle = Some(repair_id3_mojibake(text)),
                        ItemKey::Bpm | ItemKey::IntegerBpm => {
                            bpm = text.parse::<f64>().ok().map(|v| v.round() as i64)
                        }
                        ItemKey::Comment => comment = Some(repair_id3_mojibake(text)),
                        ItemKey::FlagCompilation => {
                            compilation = text == "1" || text.eq_ignore_ascii_case("true")
                        }
                        ItemKey::ReplayGainTrackGain => rg_track_gain = parse_rg_db(text),
                        ItemKey::ReplayGainTrackPeak => rg_track_peak = text.parse::<f64>().ok(),
                        ItemKey::ReplayGainAlbumGain => rg_album_gain = parse_rg_db(text),
                        ItemKey::ReplayGainAlbumPeak => rg_album_peak = text.parse::<f64>().ok(),
                        ItemKey::Lyrics | ItemKey::UnsyncLyrics if lyrics.is_none() => {
                            lyrics = Some(repair_id3_mojibake(text));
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

    if artist_parts.is_empty() {
        push_split_artist(&mut artist_parts, &artist_name);
    }
    artist_name = artist_parts.join("; ");
    if album_artist_parts.is_empty() {
        if let Some(raw_aa) = album_artist_name.as_deref() {
            push_split_artist(&mut album_artist_parts, raw_aa);
        }
    }
    let final_album_artist = if album_artist_parts.is_empty() {
        artist_name.clone()
    } else {
        album_artist_parts.join("; ")
    };
    let artists = music_local_store::track_artist_refs(library_id, &artist_name);
    let album_artists = music_local_store::track_artist_refs(library_id, &final_album_artist);
    let primary_artist_id = artists
        .first()
        .map(|a| a.id.clone())
        .unwrap_or_else(|| artist_id(library_id, &artist_name));
    let primary_album_artist_id = album_artists
        .first()
        .map(|a| a.id.clone())
        .unwrap_or_else(|| artist_id(library_id, &final_album_artist));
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
        artist_id: primary_artist_id,
        artist_name,
        album_artist_id: primary_album_artist_id,
        album_artist_name: final_album_artist,
        artists,
        album_artists,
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

fn push_split_artist(target: &mut Vec<String>, raw: &str) {
    for part in music_local_store::split_artist_names(raw) {
        if !target
            .iter()
            .any(|existing| existing.eq_ignore_ascii_case(&part))
            && !target
                .iter()
                .any(|existing| existing.to_lowercase() == part.to_lowercase())
        {
            target.push(part);
        }
    }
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

pub(crate) fn repair_id3_mojibake(raw: &str) -> String {
    if raw.is_ascii() || !raw.chars().all(|c| (c as u32) <= 0xFF) {
        return raw.to_string();
    }
    let bytes: Vec<u8> = raw.chars().map(|c| c as u8).collect();
    if let Ok(utf8) = std::str::from_utf8(&bytes) {
        if !has_disallowed_control(utf8) {
            return utf8.to_string();
        }
    }
    if looks_like_western_latin1(&bytes) {
        return raw.to_string();
    }
    let encodings = [
        encoding_rs::GB18030,
        encoding_rs::SHIFT_JIS,
        encoding_rs::BIG5,
    ];
    let mut best: Option<(i32, String)> = None;
    for enc in encodings {
        let (decoded, _, had_errors) = enc.decode(&bytes);
        if had_errors || has_disallowed_control(&decoded) {
            continue;
        }
        let Some(score) = score_cjk_decoding(&decoded, enc, &bytes) else {
            continue;
        };
        if best
            .as_ref()
            .is_none_or(|(best_score, _)| score > *best_score)
        {
            best = Some((score, decoded.into_owned()));
        }
    }
    best.map(|(_, s)| s).unwrap_or_else(|| raw.to_string())
}

fn has_disallowed_control(s: &str) -> bool {
    s.chars()
        .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
}

fn looks_like_western_latin1(bytes: &[u8]) -> bool {
    let has_c1_or_symbol = bytes.iter().any(|&b| (0x80..=0xBF).contains(&b));
    let has_adjacent_high = bytes.windows(2).any(|w| w[0] >= 0x80 && w[1] >= 0x80);
    !has_c1_or_symbol && !has_adjacent_high
}

fn score_cjk_decoding(
    decoded: &str,
    enc: &'static encoding_rs::Encoding,
    bytes: &[u8],
) -> Option<i32> {
    let mut score = 0i32;
    let mut cjk_or_kana = 0i32;
    for c in decoded.chars() {
        match c as u32 {
            0x3040..=0x30FF => {
                cjk_or_kana += 1;
                score += 5;
            }
            0x4E00..=0x9FFF => {
                cjk_or_kana += 1;
                score += 3;
            }
            0x3000..=0x303F | 0xFF01..=0xFF60 => score += 1,
            0xFF61..=0xFF9F | 0xE000..=0xF8FF | 0xFFFD => score -= 4,
            0x0080..=u32::MAX => score -= 1,
            _ => {}
        }
    }
    if cjk_or_kana == 0 {
        return None;
    }
    score += encoding_range_bonus(enc, bytes);
    (score > 0).then_some(score)
}

fn encoding_range_bonus(enc: &'static encoding_rs::Encoding, bytes: &[u8]) -> i32 {
    let mut bonus = 0i32;
    let mut i = 0;
    while i < bytes.len() {
        let b0 = bytes[i];
        if b0 < 0x80 || i + 1 >= bytes.len() {
            i += 1;
            continue;
        }
        let b1 = bytes[i + 1];
        if enc == encoding_rs::GB18030 {
            if (0xB0..=0xD7).contains(&b0) && (0xA1..=0xFE).contains(&b1) {
                bonus += 2;
            } else if (0xD8..=0xF7).contains(&b0) && (0xA1..=0xFE).contains(&b1) {
                bonus += 1;
            } else if b1 < 0xA1 {
                bonus -= 1;
            }
        } else if enc == encoding_rs::BIG5 {
            if (0xA4..=0xC6).contains(&b0)
                && ((0x40..=0x7E).contains(&b1) || (0xA1..=0xFE).contains(&b1))
            {
                bonus += 2;
            }
        } else if enc == encoding_rs::SHIFT_JIS && (0x81..=0x9F).contains(&b0) {
            bonus += 2;
        }
        i += 2;
    }
    bonus
}

#[cfg(test)]
mod tests {
    use super::repair_id3_mojibake;

    fn to_latin1_mojibake(enc: &'static encoding_rs::Encoding, text: &str) -> String {
        let (bytes, _, had_errors) = enc.encode(text);
        assert!(
            !had_errors,
            "test fixture failed to encode as {}",
            enc.name()
        );
        bytes.iter().map(|&b| b as char).collect()
    }

    #[test]
    fn preserves_ascii_and_valid_utf8() {
        assert_eq!(repair_id3_mojibake("Hello World"), "Hello World");
        assert_eq!(repair_id3_mojibake("周杰伦 - 晴天"), "周杰伦 - 晴天");
        assert_eq!(repair_id3_mojibake("宇多田ヒカル"), "宇多田ヒカル");
    }

    #[test]
    fn preserves_western_european_latin1() {
        for sample in [
            "Café",
            "Björk",
            "Über",
            "François",
            "Mötley Crüe",
            "Sigur Rós",
        ] {
            assert_eq!(repair_id3_mojibake(sample), sample);
        }
    }

    #[test]
    fn repairs_utf8_stored_in_latin1_frame() {
        let raw: String = "周杰伦 - 夜曲"
            .as_bytes()
            .iter()
            .map(|&b| b as char)
            .collect();
        assert_eq!(repair_id3_mojibake(&raw), "周杰伦 - 夜曲");
    }

    #[test]
    fn repairs_gbk_mojibake() {
        for sample in ["周杰伦", "晴天", "七里香", "青花瓷 - 周杰伦"] {
            let mojibake = to_latin1_mojibake(encoding_rs::GB18030, sample);
            assert_eq!(repair_id3_mojibake(&mojibake), sample);
        }
    }

    #[test]
    fn repairs_shift_jis_mojibake() {
        for sample in ["宇多田ヒカル", "残酷な天使のテーゼ", "夜に駆ける"] {
            let mojibake = to_latin1_mojibake(encoding_rs::SHIFT_JIS, sample);
            assert_eq!(repair_id3_mojibake(&mojibake), sample);
        }
    }

    #[test]
    fn repairs_big5_mojibake() {
        for sample in ["周杰倫", "簡單愛", "聽媽媽的話"] {
            let mojibake = to_latin1_mojibake(encoding_rs::BIG5, sample);
            assert_eq!(repair_id3_mojibake(&mojibake), sample);
        }
    }
}
