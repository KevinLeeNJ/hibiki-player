import { getMediaVersion } from '/@/shared/lyrics/song-identity';
import { Song } from '/@/shared/types/domain-types';

const FNV_OFFSET_BASIS = 2166136261;
const FNV_PRIME = 16777619;

/**
 * Produces a stable revision token for server-side lyrics and metadata caching.
 * Changes whenever the audio file size/duration, server `updatedAt`, core tags
 * (`name`/`artistName`/`albumArtistName`/`album`), or embedded tag lyrics change.
 */
export function getSongRevision(
    song: Pick<
        Song,
        | 'album'
        | 'albumArtistName'
        | 'artistName'
        | 'duration'
        | 'lyrics'
        | 'name'
        | 'size'
        | 'updatedAt'
    >,
): string {
    const media = getMediaVersion(song);
    const updated = song.updatedAt ?? '';
    const lyricsSig = song.lyrics ? `${song.lyrics.length}:${hashShort(song.lyrics)}` : '0';
    const tagRaw = [
        song.name ?? '',
        song.artistName ?? '',
        song.albumArtistName ?? '',
        song.album ?? '',
    ]
        .map((v) => v.trim().toLowerCase())
        .join('\0');
    const tagSig = hashShort(tagRaw);
    return `${media}|u:${updated}|t:${tagSig}|l:${lyricsSig}`;
}

function hashShort(raw: string): string {
    let hash = FNV_OFFSET_BASIS;
    for (let i = 0; i < raw.length; i += 1) {
        hash ^= raw.charCodeAt(i);
        hash = Math.imul(hash, FNV_PRIME);
    }
    return (hash >>> 0).toString(36);
}
