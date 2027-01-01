import {
    isOnlineSong,
    parseBiliSongId,
} from '/@/renderer/features/search/utils/streaming-track-to-song';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { publishScrobbleDebug, usePlayerStore } from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { QueueSong, ServerType } from '/@/shared/types/domain-types';

export type TrackScrobbleKind = 'local' | 'online' | 'remote';

export function classifyScrobbleTrack(
    song?: Pick<QueueSong, '_serverId' | '_serverType' | 'id'>,
): TrackScrobbleKind {
    if (song && isOnlineSong(song)) return 'online';
    if (song?._serverType === ServerType.LOCAL) return 'local';
    return 'remote';
}

export function reportStreamingScrobble(song: QueueSong, listenedMs: number): void {
    const streaming = getDesktopBridge()?.hostBridge?.streaming;
    if (!streaming) return;
    const bili = parseBiliSongId(song.id);
    const playedSecs = Math.max(1, Math.round((listenedMs || song.duration || 0) / 1000));
    publishScrobbleDebug({
        streamingError: undefined,
        streamingResults: [],
        streamingSyncing: true,
    });
    void streaming
        .scrobble({
            album: song.album || null,
            artist: song.artistName || song.artists?.[0]?.name || null,
            bvid: bili?.bvid ?? null,
            cid: bili?.cid ?? null,
            durationMs: song.duration ? Math.round(song.duration) : null,
            playedSecs,
            sourceId: bili ? bili.bvid : (song._onlineSource?.id ?? null),
            sourcePlatform: bili ? 'bili' : (song._onlineSource?.platform ?? null),
            title: song.name,
        })
        .then((results) => {
            const safeResults = Array.isArray(results) ? results : [];
            const failed = safeResults.filter((r) => !r.ok && !r.unmatched);
            if (failed.length > 0) {
                logger.warn('Streaming scrobble completed with errors', {
                    failed,
                    songId: song.id,
                    title: song.name,
                });
            } else if (safeResults.length > 0) {
                logger.info('Streaming scrobble completed', {
                    platforms: safeResults.map((r) => r.platform),
                    songId: song.id,
                });
            }
            if (usePlayerStore.getState().getCurrentSong()?.id === song.id) {
                publishScrobbleDebug({
                    streamingError: undefined,
                    streamingResults: safeResults,
                    streamingSyncing: false,
                });
            }
        })
        .catch((error) => {
            const message = error instanceof Error ? error.message : String(error);
            logger.warn('Streaming scrobble failed', { error: message, songId: song.id });
            if (usePlayerStore.getState().getCurrentSong()?.id === song.id) {
                publishScrobbleDebug({
                    streamingError: message,
                    streamingResults: [],
                    streamingSyncing: false,
                });
            }
        });
}
