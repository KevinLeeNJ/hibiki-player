import { useEffect } from 'react';

import { getItemImageRequest } from '/@/renderer/components/item-image/item-image';
import { lyricsQueries } from '/@/renderer/features/lyrics/api/lyrics-api';
import { preloadFullScreenPlayer } from '/@/renderer/layouts/default-layout/full-screen-overlay';
import { queryClient } from '/@/renderer/lib/react-query';
import { preloadPrimaryRouteChunksOnIdle } from '/@/renderer/router/route-preload';
import { useCurrentServerId, usePlayerData, usePlayerSong } from '/@/renderer/store';
import { preloadImageRequests } from '/@/renderer/utils/cover-preloader';
import { LibraryItem, QueueSong } from '/@/shared/types/domain-types';

const CURRENT_LYRICS_PREFETCH_MS = 100;
const NEXT_ASSETS_PREFETCH_MS = 1500;
const IDLE_WARMUP_MS = 1200;

function preloadSongCovers(song: QueueSong, priority: 'high' | 'low' = 'low'): void {
    if (!song.imageId && !song.imageUrl) {
        return;
    }

    const sizes = ['table', 'itemCard', 'fullScreenPlayer'] as const;
    const requests = sizes.map((type) =>
        getItemImageRequest({
            id: song.imageId || undefined,
            imageUrl: song.imageUrl || undefined,
            itemType: LibraryItem.SONG,
            preferLocalCache: true,
            priority,
            serverId: song._serverId,
            type,
        }),
    );
    preloadImageRequests(requests, { priority });
}

/**
 * Keeps the active and upcoming tracks' lyrics and cover art warm in the background,
 * and preloads primary route and fullscreen player chunks during browser idle time.
 */
export const usePrefetchPlayerAssets = () => {
    const serverId = useCurrentServerId();
    const currentSong = usePlayerSong();
    const { nextSong } = usePlayerData();

    useEffect(() => {
        if (!serverId || typeof window === 'undefined') {
            return;
        }

        const runWarmup = () => {
            void preloadFullScreenPlayer();
            preloadPrimaryRouteChunksOnIdle();
        };

        if (typeof window.requestIdleCallback === 'function') {
            const idleId = window.requestIdleCallback(runWarmup, { timeout: IDLE_WARMUP_MS });
            return () => window.cancelIdleCallback?.(idleId);
        }

        const timer = window.setTimeout(runWarmup, IDLE_WARMUP_MS);
        return () => window.clearTimeout(timer);
    }, [serverId]);

    useEffect(() => {
        if (!currentSong?._serverId || !currentSong?.id) {
            return;
        }

        preloadSongCovers(currentSong);

        const song = currentSong;
        const timer = setTimeout(() => {
            void queryClient.prefetchQuery(
                lyricsQueries.songLyrics(
                    {
                        query: { songId: song.id },
                        serverId: song._serverId,
                    },
                    song,
                ),
            );
        }, CURRENT_LYRICS_PREFETCH_MS);

        return () => clearTimeout(timer);
    }, [currentSong]);

    useEffect(() => {
        if (!nextSong?._serverId || !nextSong?.id || nextSong.id === currentSong?.id) {
            return;
        }

        const upcoming = nextSong;
        const timer = setTimeout(() => {
            preloadSongCovers(upcoming);
            void queryClient.prefetchQuery(
                lyricsQueries.songLyrics(
                    {
                        query: { songId: upcoming.id },
                        serverId: upcoming._serverId,
                    },
                    upcoming,
                ),
            );
        }, NEXT_ASSETS_PREFETCH_MS);

        return () => clearTimeout(timer);
    }, [currentSong?.id, nextSong]);
};
