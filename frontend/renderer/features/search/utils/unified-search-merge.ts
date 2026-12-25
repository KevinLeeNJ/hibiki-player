import type { StreamingTrack, UserSourceStatus } from '/@/shared/backend/streaming';
import type { Song } from '/@/shared/types/domain-types';

import { isSameTrack } from '/@/renderer/features/artists/utils/track-match';
import {
    type OnlineSearchRow,
    streamingTrackToTableRow,
} from '/@/renderer/features/search/utils/streaming-track-to-song';

export type UnifiedSongRow = Song & {
    _onlineTrack?: StreamingTrack;
    _playableSong: null | Song;
    _sourceKind: 'library' | 'online';
};

export function mergeUnifiedSearchSongs(
    librarySongs: Song[],
    onlineTracks: StreamingTrack[],
    resolveCoverUrl: (track: StreamingTrack) => null | string,
    sourceStatus?: UserSourceStatus,
): UnifiedSongRow[] {
    const seen = new Set<string>();
    const accepted: Array<{ artistKey: string; durationMs: number; title: string }> = [];
    const rows: UnifiedSongRow[] = [];

    const isDuplicate = (title: string, artist: string | undefined, durationMs: number) => {
        const key = buildDedupeKey(title, artist);
        if (key && seen.has(key)) return true;
        const artistKey = normalizeKey(artist?.split(/[·/&,，、]/)[0]);
        return accepted.some((existing) => {
            if (artistKey && existing.artistKey && artistKey !== existing.artistKey) {
                return false;
            }
            return isSameTrack(
                { durationMs: existing.durationMs, title: existing.title },
                { durationMs, title },
            );
        });
    };

    const record = (title: string, artist: string | undefined, durationMs: number) => {
        const key = buildDedupeKey(title, artist);
        if (key) seen.add(key);
        accepted.push({
            artistKey: normalizeKey(artist?.split(/[·/&,，、]/)[0]),
            durationMs,
            title,
        });
    };

    for (const song of librarySongs) {
        const artist = song.artistName || song.artists?.[0]?.name;
        if (isDuplicate(song.name, artist, song.duration || 0)) continue;
        record(song.name, artist, song.duration || 0);
        rows.push({
            ...song,
            _playableSong: song,
            _sourceKind: 'library',
        });
    }

    for (const track of onlineTracks) {
        const artist = track.artists[0];
        if (isDuplicate(track.title, artist, track.durationMs ?? 0)) continue;
        record(track.title, artist, track.durationMs ?? 0);
        const onlineRow: OnlineSearchRow = streamingTrackToTableRow(
            track,
            resolveCoverUrl(track),
            sourceStatus,
        );
        rows.push({
            ...onlineRow,
            _sourceKind: 'online',
        });
    }

    return rows;
}

function buildDedupeKey(title: string, artist?: null | string): string {
    const normalizedTitle = normalizeKey(title);
    if (!normalizedTitle) return '';
    const primaryArtist = normalizeKey(artist?.split(/[·/&,，、]/)[0]);
    return `${normalizedTitle}::${primaryArtist}`;
}

function normalizeKey(value?: null | string): string {
    return (value ?? '')
        .toLowerCase()
        .replace(/[\s\-_()[\]（）【】·/&,，、'"`]+/g, '')
        .trim();
}
