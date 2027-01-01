use super::model::{LocalArtistRef, LocalTrack};
use std::collections::HashSet;

pub fn split_artist_names(raw: &str) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for part in raw.split([';', '；']) {
        let name = part.trim();
        if name.is_empty() {
            continue;
        }
        if seen.insert(name.to_lowercase()) {
            out.push(name.to_string());
        }
    }
    if out.is_empty() {
        out.push("Unknown Artist".to_string());
    }
    out
}

fn fnv1a_64(seed: u64, input: &str) -> u64 {
    let mut h = seed;
    for b in input.bytes() {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

pub fn local_artist_id(library_id: &str, artist_name: &str) -> String {
    let key = format!("{library_id}\0{}", artist_name.trim().to_lowercase());
    let h1 = fnv1a_64(0xcbf2_9ce4_8422_2325, &key);
    let h2 = fnv1a_64(0x8422_2325_cbf2_9ce4, &key);
    format!("ar-{h1:016x}{:04x}", h2 & 0xffff)
}

pub fn track_artist_refs(library_id: &str, raw_name: &str) -> Vec<LocalArtistRef> {
    split_artist_names(raw_name)
        .into_iter()
        .map(|name| LocalArtistRef {
            id: local_artist_id(library_id, &name),
            name,
        })
        .collect()
}

pub fn track_all_artist_refs(
    track: &LocalTrack,
    include_album_artists: bool,
) -> Vec<LocalArtistRef> {
    if !include_album_artists {
        return track_artist_refs(&track.library_id, &track.artist_name);
    }
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for r in track_artist_refs(&track.library_id, &track.album_artist_name)
        .into_iter()
        .chain(track_artist_refs(&track.library_id, &track.artist_name))
    {
        if seen.insert(r.id.clone()) {
            out.push(r);
        }
    }
    out
}
