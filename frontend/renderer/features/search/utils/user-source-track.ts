import type { ResolveStreamUrlRequest, StreamingTrack } from '/@/shared/backend/streaming';
import type { OnlineSourceTrack, Song } from '/@/shared/types/domain-types';

export function sourceRequest(song: Song, source: OnlineSourceTrack): ResolveStreamUrlRequest {
    const { albumId, copyrightId, hashes, id, mediaMid, platform, songId } = source;
    const seconds = Math.floor(song.duration / 1000);
    const interval = [Math.floor(seconds / 60), seconds % 60]
        .map((part) => String(part).padStart(2, '0'))
        .join(':');
    const types = Object.entries(hashes ?? {}).map(([type, hash]) => ({ hash, type }));
    return {
        musicInfo: {
            _types: Object.fromEntries(types.map((entry) => [entry.type, entry])),
            albumId,
            albumName: song.album,
            copyrightId,
            hash: platform === 'kg' ? id : undefined,
            img: song.imageUrl,
            interval,
            mediaId: mediaMid,
            name: song.name,
            singer: song.artists.map((artist) => artist.name).join('、'),
            songId: songId ?? id,
            songmid: platform === 'kg' ? (songId ?? id) : id,
            source: platform,
            types,
        },
        platform,
        quality: 'flac24bit',
    };
}

// Keep stable platform identifiers in the queue. Resolve ephemeral URLs only
// when the player actually loads or prefetches this song.
export function sourceTrack(track: StreamingTrack): OnlineSourceTrack | undefined {
    if (track.platform === 'bili') return undefined;
    const { extra, id, platform } = track;
    const info: OnlineSourceTrack = { albumId: track.albumId, id, platform };
    if (platform === 'tx') {
        info.songId = identifier(extra?.songId);
        info.mediaMid = identifier(extra?.mediaMid);
    } else if (platform === 'mg') {
        info.copyrightId = identifier(extra?.copyrightId);
    } else if (platform === 'kg') {
        info.songId = identifier(extra?.albumAudioId);
        info.hashes = { '128k': id };
        if (extra?.hashes && typeof extra.hashes === 'object') {
            for (const [type, hash] of Object.entries(extra.hashes)) {
                if (
                    typeof hash === 'string' &&
                    hash &&
                    ['320k', 'flac', 'flac24bit'].includes(type)
                ) {
                    info.hashes[type] = hash;
                }
            }
        }
    }
    return info;
}

function identifier(value: unknown): string | undefined {
    return typeof value === 'number' || typeof value === 'string' ? String(value) : undefined;
}
