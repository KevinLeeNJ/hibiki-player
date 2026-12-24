import { useQueryClient } from '@tanstack/react-query';
import React, { useEffect } from 'react';

import { eventEmitter } from '/@/renderer/events/event-emitter';
import { runAutoDjAlbumIds } from '/@/renderer/features/player/auto-dj/auto-dj-albums';
import { runAutoDjSongs } from '/@/renderer/features/player/auto-dj/auto-dj-songs';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { getAlbumSongsById } from '/@/renderer/features/player/utils';
import { isOnlineSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import {
    AUTO_DJ_STRATEGY,
    getSongAtQueueIndex,
    isShuffleEnabled,
    resolveQueueIndex,
    useAutoDJSettings,
    useCurrentServer,
    useCurrentServerId,
    usePlayerStore,
    usePlayerStoreBase,
    useSettingsStore,
} from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { sortSongsByFetchedOrder } from '/@/shared/api/utils';
import { LibraryItem, type Song } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

export const useAutoDJ = () => {
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();
    const server = useCurrentServer();
    const player = usePlayer();
    const settings = useAutoDJSettings();

    useEffect(() => {
        const albumStrategy = settings.albumStrategy ?? AUTO_DJ_STRATEGY.SIMILAR;
        const songStrategy = settings.songStrategy ?? AUTO_DJ_STRATEGY.SIMILAR;

        let generation = 0;
        const unsubscribe = usePlayerStoreBase.subscribe(
            (state) => {
                const isShuffled = isShuffleEnabled(state);
                const total = isShuffled ? state.queue.shuffled.length : state.queue.default.length;
                const remaining = Math.max(0, total - state.player.index - 1);
                const queueIndex = resolveQueueIndex(state);
                const song = getSongAtQueueIndex(state.queue, queueIndex);

                return { index: queueIndex, remaining, song };
            },
            async (properties) => {
                const request = ++generation;
                if (!settings.enabled || (!serverId && !isOnlineSong(properties.song))) {
                    return;
                }

                const currentIsOnline = Boolean(
                    properties.song?.id && isOnlineSong(properties.song),
                );
                if (!properties.song?.id) {
                    return;
                }
                if (currentIsOnline && settings.mode === 'albums') {
                    return;
                }
                if (!currentIsOnline && (!serverId || properties.song._serverId !== serverId)) {
                    return;
                }

                if (properties.remaining >= settings.timing) {
                    return;
                }

                logger.info('Auto DJ triggered', {
                    remaining: properties.remaining,
                    songId: properties.song?.id,
                    songName: properties.song?.name,
                });

                try {
                    const items = queueItems(serverId);
                    const musicFolderId = server?.musicFolderId?.length
                        ? server.musicFolderId
                        : undefined;
                    const runnerDepsBase = {
                        allowDuplicates: settings.allowDuplicates,
                        itemCount: settings.itemCount,
                        musicFolderId,
                        onlySimilar: settings.onlySimilar,
                        queryClient,
                        serverId,
                    };

                    let songs: Song[];
                    if (settings.mode === 'albums') {
                        const id = await runAutoDjAlbumIds({
                            ...runnerDepsBase,
                            albumStrategy,
                            currentSong: properties.song,
                            queueAlbumIdSet: new Set(items.map((item) => item.albumId)),
                        });
                        if (request !== generation || !id.length) return;
                        const page = await getAlbumSongsById({
                            id,
                            query: { musicFolderId },
                            queryClient,
                            serverId,
                        });
                        const selected = new Set(id);
                        const tracks = page.items.filter((song) => selected.has(song.albumId));
                        songs = sortSongsByFetchedOrder(tracks, id, LibraryItem.ALBUM);
                    } else {
                        const currentIdx = items.findIndex(
                            (item) => item._uniqueId === properties.song?._uniqueId,
                        );
                        const recentSongs =
                            currentIdx > 0
                                ? items.slice(Math.max(0, currentIdx - 3), currentIdx).reverse()
                                : [];
                        songs = await runAutoDjSongs({
                            ...runnerDepsBase,
                            currentSong: properties.song,
                            queueSongIdSet: new Set(items.map((item) => item.id)),
                            recentSongs,
                            songStrategy,
                        });
                    }

                    if (request !== generation) return;
                    const available = availableSongs(
                        songs,
                        serverId,
                        settings.allowDuplicates,
                        settings.mode === 'albums',
                    );
                    if (available.length) {
                        player.addToQueueByData(available, Play.LAST);
                        eventEmitter.emit('AUTODJ_QUEUE_ADDED', { songCount: available.length });
                    }
                } catch (error) {
                    logger.error('Auto DJ failed', {
                        error: (error as Error).message,
                        songId: properties.song?.id,
                    });
                }
            },
            {
                equalityFn: (a, b) => {
                    return a.song?._uniqueId === b.song?._uniqueId && a.remaining === b.remaining;
                },
            },
        );

        return () => {
            generation++;
            unsubscribe();
        };
    }, [
        player,
        queryClient,
        server,
        serverId,
        settings.enabled,
        settings.albumStrategy,
        settings.allowDuplicates,
        settings.itemCount,
        settings.mode,
        settings.onlySimilar,
        settings.songStrategy,
        settings.timing,
    ]);
};

// An edit can replace upcoming tracks without changing the remaining count.
function availableSongs(
    songs: Song[],
    serverId: string,
    allowDuplicates: boolean,
    albums: boolean,
) {
    const queued = allowDuplicates ? [] : queueItems(serverId);
    const ids = new Set(queued.map((song) => song.id));
    const albumIds = new Set(queued.map((song) => song.albumId));
    return songs.filter((song) => {
        const allowedServer = song._serverId === serverId || isOnlineSong(song);
        if (!song.id || song.missing || !allowedServer || ids.has(song.id)) return false;
        if (albums && albumIds.has(song.albumId)) return false;
        ids.add(song.id);
        return true;
    });
}

function queueItems(serverId: string) {
    return usePlayerStore
        .getState()
        .getQueue()
        .items.filter((item) => item._serverId === serverId || isOnlineSong(item));
}

const AutoDJHookInner = () => {
    useAutoDJ();
    return null;
};

export const AutoDJHook = () => {
    const isAutoDJEnabled = useSettingsStore((state) => state.autoDJ.enabled);

    if (!isAutoDJEnabled) {
        return null;
    }

    return React.createElement(AutoDJHookInner);
};
