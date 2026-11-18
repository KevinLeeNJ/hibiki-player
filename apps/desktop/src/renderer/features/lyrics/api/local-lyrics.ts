import { api } from '/@/renderer/api';
import { hasLyricsContent } from '/@/renderer/features/lyrics/api/lyrics-utils';
import { getServerById } from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { hasFeature } from '/@/shared/api/utils';
import { parseLrc } from '/@/shared/lyrics';
import {
    FullLyricsMetadata,
    LyricsResponse,
    QueueSong,
    StructuredLyric,
} from '/@/shared/types/domain-types';
import { ServerFeature } from '/@/shared/types/features-types';

export type LocalLyrics = FullLyricsMetadata | null | StructuredLyric[];

const formatTagLyrics = (lyrics: string): LyricsResponse => {
    const { lines } = parseLrc(lyrics);
    if (lines.length) return lines;

    const alternateLines = Array.from(lyrics.matchAll(/^\[(\d+),\d+]([^\r\n]+)/gm), (match) => ({
        startMs: Number(match[1]),
        text: match[2].replaceAll(/\(\d+,\d+\)/g, '').replaceAll(/\s([,.])/g, '$1'),
    }));
    return alternateLines.length ? alternateLines : lyrics;
};

export async function fetchLocalLyrics({
    serverId,
    signal,
    song,
}: {
    serverId: string;
    signal: AbortSignal;
    song: QueueSong;
}): Promise<LocalLyrics> {
    const server = getServerById(serverId);
    const lyricsArgs = {
        apiClientProps: { serverId, signal },
        query: { songId: song.id },
    };
    const metadata = {
        artist: song.artists?.[0]?.name,
        name: song.name,
        remote: false,
        source: server?.name ?? 'music server',
    };

    try {
        if (server && hasFeature(server, ServerFeature.LYRICS_MULTIPLE_STRUCTURED)) {
            const structured = await api.controller.getStructuredLyrics(lyricsArgs);
            const available = structured?.filter(({ lyrics }) => hasLyricsContent(lyrics));
            if (available?.length) return available;
        } else if (server && hasFeature(server, ServerFeature.LYRICS_SINGLE_STRUCTURED)) {
            const lyrics = await api.controller.getLyrics(lyricsArgs);
            if (lyrics && hasLyricsContent(lyrics)) return { ...metadata, lyrics };
        }
    } catch (error) {
        signal.throwIfAborted();
        logger.warn('Music library lyrics request failed', { error });
    }

    const lyrics = song.lyrics?.trim() ? formatTagLyrics(song.lyrics) : null;
    return lyrics && hasLyricsContent(lyrics) ? { ...metadata, lyrics } : null;
}

export function hasLocalLyrics(local: LocalLyrics): boolean {
    return Array.isArray(local)
        ? local.some(({ lyrics }) => hasLyricsContent(lyrics))
        : hasLyricsContent(local?.lyrics);
}
