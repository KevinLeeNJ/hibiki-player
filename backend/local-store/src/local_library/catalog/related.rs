use super::{build_artists, load_library_tracks, LocalArtist, LocalTrack, Store, StoreError};
use std::cmp::Reverse;
use std::collections::{HashMap, HashSet};

fn credits(track: &LocalTrack) -> impl Iterator<Item = &str> {
    track
        .artists
        .iter()
        .chain(&track.album_artists)
        .map(|a| a.id.as_str())
}

fn scores<'a>(tracks: &'a [LocalTrack], id: &str) -> HashMap<&'a str, [usize; 3]> {
    let mut albums = HashSet::new();
    let mut genres = HashSet::new();
    for track in tracks
        .iter()
        .filter(|t| credits(t).any(|credit| credit == id))
    {
        albums.insert(&track.album_id);
        genres.extend(
            track
                .genres
                .iter()
                .filter(|g| !g.trim().is_empty())
                .map(|g| g.to_lowercase()),
        );
    }

    // Prefer direct collaborators, then shared albums, then shared genres.
    let mut scores = HashMap::new();
    for track in tracks {
        let rank = if credits(track).any(|credit| credit == id) {
            0
        } else if albums.contains(&track.album_id) {
            1
        } else if track
            .genres
            .iter()
            .any(|g| genres.contains(&g.to_lowercase()))
        {
            2
        } else {
            continue;
        };
        for credit in credits(track).collect::<HashSet<_>>() {
            if credit != id {
                scores.entry(credit).or_insert([0; 3])[rank] += 1;
            }
        }
    }
    scores
}

impl Store {
    pub fn local_related_artists(
        &self,
        library_id: &str,
        id: &str,
        limit: usize,
    ) -> Result<Vec<LocalArtist>, StoreError> {
        let tracks = load_library_tracks(self, library_id)?;
        let scores = scores(&tracks, id);
        if scores.is_empty() {
            return Ok(Vec::new());
        }
        let mut artists = build_artists(self, library_id, &tracks, true)?;
        artists.retain(|a| scores.contains_key(a.id.as_str()));
        artists.sort_by_key(|a| (Reverse(scores[a.id.as_str()]), a.name.to_lowercase()));
        artists.truncate(limit);
        Ok(artists)
    }
}
