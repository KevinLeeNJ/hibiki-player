import { Album, RelatedArtist } from '/@/shared/types/domain-types';

export function relatedArtists(
    id: string,
    recommendations?: null | RelatedArtist[],
    albums?: Pick<Album, 'albumArtists' | 'artists'>[],
) {
    const candidates = new Map<string, RelatedArtist>();
    const add = (artist: RelatedArtist) => {
        if (
            !artist.id ||
            ['-1', id, 'null', 'undefined'].includes(artist.id) ||
            !artist.name ||
            candidates.has(artist.id)
        )
            return;
        candidates.set(artist.id, artist);
    };
    recommendations?.forEach(add);
    if (!candidates.size) {
        for (const album of albums ?? []) {
            album.artists.forEach(add);
            album.albumArtists.forEach(add);
            if (candidates.size >= 10) break;
        }
    }
    return Array.from(candidates.values()).slice(0, 10);
}
