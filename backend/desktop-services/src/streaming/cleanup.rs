use super::clean::normalize_match_text;
use music_local_store::{EntityMetadataRef, LocalTrack, OrphanedEntityRef};
use std::collections::HashSet;

pub fn build_cleanup_prefixes(
    orphans: &[OrphanedEntityRef],
    purged_server_id: Option<&str>,
) -> (Vec<String>, Vec<String>) {
    let mut meta_prefixes = HashSet::new();
    let mut cover_prefixes = HashSet::new();

    if let Some(sid) = purged_server_id.map(str::trim).filter(|s| !s.is_empty()) {
        cover_prefixes.insert(format!("subsonic:{sid}:"));
        cover_prefixes.insert(format!("jellyfin:{sid}:"));
    }

    for orphan in orphans {
        let entity = orphan.entity_type.trim().to_ascii_lowercase();
        let name_norm = normalize_match_text(&orphan.name);
        let artist_norm = normalize_match_text(&orphan.artist);
        let name_lower = orphan.name.trim().to_lowercase();
        let artist_lower = orphan.artist.trim().to_lowercase();

        match entity.as_str() {
            "artist" => {
                if !name_norm.is_empty() {
                    meta_prefixes.insert(format!("meta:v1:artist:{name_norm}:"));
                    meta_prefixes.insert(format!("meta:v2:artist:{name_norm}:"));
                    meta_prefixes.insert(format!("meta:v3:artist:{name_norm}:"));
                }
                if !name_lower.is_empty() {
                    cover_prefixes.insert(format!("meta:artist:{name_lower}"));
                    cover_prefixes.insert(format!("meta:v2:artist:{name_lower}"));
                    cover_prefixes.insert(format!("meta:v3:artist:{name_lower}"));
                }
            }
            "album" => {
                if !name_norm.is_empty() {
                    meta_prefixes.insert(format!("meta:v1:album:{name_norm}:{artist_norm}:"));
                    meta_prefixes.insert(format!("meta:v2:album:{name_norm}:{artist_norm}:"));
                    meta_prefixes.insert(format!("meta:v3:album:{name_norm}:{artist_norm}:"));
                }
                if !name_lower.is_empty() {
                    cover_prefixes.insert(format!("meta:album:{artist_lower}:{name_lower}"));
                    cover_prefixes.insert(format!("meta:v2:album:{artist_lower}:{name_lower}"));
                    cover_prefixes.insert(format!("meta:v3:album:{artist_lower}:{name_lower}"));
                }
            }
            "song" => {
                if !name_norm.is_empty() {
                    meta_prefixes.insert(format!("meta:v1:song:{name_norm}:{artist_norm}:"));
                    meta_prefixes.insert(format!("meta:v2:song:{name_norm}:{artist_norm}:"));
                    meta_prefixes.insert(format!("meta:v3:song:{name_norm}:{artist_norm}:"));
                }
                if !name_lower.is_empty() {
                    cover_prefixes.insert(format!("meta:song:{artist_lower}:{name_lower}"));
                    cover_prefixes.insert(format!("meta:v2:song:{artist_lower}:{name_lower}"));
                    cover_prefixes.insert(format!("meta:v3:song:{artist_lower}:{name_lower}"));
                }
            }
            _ => {}
        }

        let image_id = orphan.image_id.trim();
        if !image_id.is_empty() && !orphan.server_id.trim().is_empty() {
            let sid = orphan.server_id.trim();
            cover_prefixes.insert(format!("subsonic:{sid}::{image_id}:"));
            let raw_id = image_id.split('|').next().unwrap_or(image_id);
            cover_prefixes.insert(format!("jellyfin:{sid}::{raw_id}:"));
        }
    }

    (
        meta_prefixes.into_iter().collect(),
        cover_prefixes.into_iter().collect(),
    )
}

pub fn build_entity_refs_for_local_tracks(
    library_id: &str,
    tracks: &[LocalTrack],
) -> Vec<EntityMetadataRef> {
    let mut out = Vec::with_capacity(tracks.len() * 3);
    let mut seen_albums = HashSet::new();
    let mut seen_artists = HashSet::new();

    for track in tracks {
        out.push(EntityMetadataRef {
            server_id: library_id.to_string(),
            entity_type: "song".into(),
            entity_id: track.id.clone(),
            name: track.title.clone(),
            artist: track.artist_name.clone(),
            album: track.album_name.clone(),
            image_id: track.cover_id.clone().unwrap_or_default(),
        });
        if !track.album_id.is_empty() && seen_albums.insert(track.album_id.clone()) {
            out.push(EntityMetadataRef {
                server_id: library_id.to_string(),
                entity_type: "album".into(),
                entity_id: track.album_id.clone(),
                name: track.album_name.clone(),
                artist: track.album_artist_name.clone(),
                album: String::new(),
                image_id: track.cover_id.clone().unwrap_or_default(),
            });
        }
        for artist_ref in music_local_store::track_all_artist_refs(track, true) {
            if seen_artists.insert(artist_ref.id.clone()) {
                out.push(EntityMetadataRef {
                    server_id: library_id.to_string(),
                    entity_type: "artist".into(),
                    entity_id: artist_ref.id,
                    name: artist_ref.name,
                    artist: String::new(),
                    album: String::new(),
                    image_id: String::new(),
                });
            }
        }
    }
    out
}
