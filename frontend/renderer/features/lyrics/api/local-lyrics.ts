import { api } from '/@/renderer/api';
import {
    getCachedServerLyrics,
    putCachedServerLyrics,
} from '/@/renderer/features/cache/server-cache-service';
import { getSongRevision } from '/@/renderer/features/cache/song-revision';
import { hasLyricsContent } from '/@/renderer/features/lyrics/api/lyrics-utils';
import { getServerById } from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { hasFeature } from '/@/shared/api/utils';
import { parseLrc } from '/@/shared/lyrics';
import {
    FullLyricsMetadata,
    LyricsResponse,
    QueueSong,
    ServerType,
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
    if (!server) return null;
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

    const isRemote = Boolean(server && server.type !== ServerType.LOCAL);
    const accountId = server?.username ?? '';
    const revision = getSongRevision(song);

    if (isRemote) {
        const cached = await getCachedServerLyrics<LocalLyrics>(
            serverId,
            accountId,
            String(song.id),
            revision,
        );
        if (cached.found) {
            if (cached.value) {
                return cached.value;
            }
            const tagLyrics = song.lyrics?.trim() ? formatTagLyrics(song.lyrics) : null;
            return tagLyrics && hasLyricsContent(tagLyrics)
                ? { ...metadata, lyrics: tagLyrics }
                : null;
        }
    }

    try {
        if (server && hasFeature(server, ServerFeature.LYRICS_MULTIPLE_STRUCTURED)) {
            const structured = await api.controller.getStructuredLyrics(lyricsArgs);
            const available = structured?.filter(({ lyrics }) => hasLyricsContent(lyrics));
            if (available?.length) {
                if (isRemote) {
                    void putCachedServerLyrics(
                        serverId,
                        accountId,
                        String(song.id),
                        revision,
                        available,
                    );
                }
                return available;
            }
            if (isRemote) {
                void putCachedServerLyrics(serverId, accountId, String(song.id), revision, null);
            }
        } else if (server && hasFeature(server, ServerFeature.LYRICS_SINGLE_STRUCTURED)) {
            const lyrics = await api.controller.getLyrics(lyricsArgs);
            if (lyrics && hasLyricsContent(lyrics)) {
                const resolved: FullLyricsMetadata = { ...metadata, lyrics };
                if (isRemote) {
                    void putCachedServerLyrics(
                        serverId,
                        accountId,
                        String(song.id),
                        revision,
                        resolved,
                    );
                }
                return resolved;
            }
            if (isRemote) {
                void putCachedServerLyrics(serverId, accountId, String(song.id), revision, null);
            }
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
