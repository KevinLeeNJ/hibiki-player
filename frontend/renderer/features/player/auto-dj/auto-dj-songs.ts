import type { QueryClient } from '@tanstack/react-query';

import {
    dedupeSongsCrossPlatform,
    strictSongDedupeKey,
} from '/@/renderer/features/recommendation/dedupe';
import {
    fetchOnlineSimilarSongs,
    recommendSongs,
} from '/@/renderer/features/recommendation/recommendation-client';
import { isOnlineSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { usePlayerStore } from '/@/renderer/store/player.store';
import { AUTO_DJ_STRATEGY, type AutoDJStrategy } from '/@/renderer/store/settings.store';
import { shuffleInPlace } from '/@/renderer/utils/shuffle';
import { Played, type QueueSong, Song } from '/@/shared/types/domain-types';

export type AutoDjSongCollectArgs = {
    allowDuplicates: boolean;
    currentSong: QueueSong;
    itemCount: number;
    musicFolderId: string | string[] | undefined;
    onlySimilar: boolean;
    queryClient: QueryClient;
    queueSongIdSet: Set<string>;
    queueSongs?: QueueSong[];
    recentSongs?: QueueSong[];
    serverId: string;
    songStrategy: AutoDJStrategy;
};

const readQueueSongsSafely = (): QueueSong[] => {
    try {
        return typeof usePlayerStore?.getState === 'function'
            ? (usePlayerStore.getState()?.getQueue?.()?.items ?? [])
            : [];
    } catch {
        return [];
    }
};

const collectExcludeKeys = (args: AutoDjSongCollectArgs): string[] => {
    if (args.allowDuplicates) return [];
    const keys = new Set<string>();
    const currentKey = strictSongDedupeKey(args.currentSong);
    if (currentKey) keys.add(currentKey);
    const queueSongs = args.queueSongs ?? readQueueSongsSafely();
    for (const item of queueSongs) {
        const key = strictSongDedupeKey(item);
        if (key) keys.add(key);
    }
    return [...keys];
};

export const runAutoDjSongs = async (args: AutoDjSongCollectArgs): Promise<Song[]> => {
    const excludeTrackIds = args.allowDuplicates ? [] : [...args.queueSongIdSet];
    const excludeKeys = collectExcludeKeys(args);
    if (isOnlineSong(args.currentSong)) {
        return fetchOnlineSimilarSongs(args.currentSong, args.itemCount, {
            excludeKeys,
            excludeTrackIds,
            profile: 'auto_dj',
        });
    }
    if (args.currentSong._serverId !== args.serverId) return [];
    if (args.songStrategy === AUTO_DJ_STRATEGY.LIBRARY_RANDOM) {
        return collectSongsLibraryRandom(args, excludeKeys);
    }
    return collectSongsSimilar(args, excludeTrackIds, excludeKeys);
};

const collectSongsLibraryRandom = async (
    args: AutoDjSongCollectArgs,
    excludeKeys: string[],
): Promise<Song[]> => {
    const randomSongs = await args.queryClient.fetchQuery(
        songsQueries.random({
            query: {
                limit: Math.max(args.itemCount * 3, 50),
                musicFolderId: args.musicFolderId,
                played: Played.All,
            },
            serverId: args.serverId,
        }),
    );

    const pool = args.allowDuplicates
        ? randomSongs.items
        : dedupeSongsCrossPlatform(randomSongs.items, {
              excludeIds: args.queueSongIdSet,
              excludeKeys,
          });
    return shuffleInPlace(pool).slice(0, args.itemCount);
};

const collectSongsSimilar = async (
    args: AutoDjSongCollectArgs,
    excludeTrackIds: string[],
    excludeKeys: string[],
): Promise<Song[]> => {
    const seedSongs = [args.currentSong, ...(args.recentSongs ?? []).slice(0, 3)];
    const ranked = await recommendSongs({
        excludeKeys,
        excludeTrackIds,
        includeOnline: true,
        limit: args.itemCount,
        musicFolderId: args.musicFolderId,
        onlySimilar: args.onlySimilar,
        profile: 'auto_dj',
        queryClient: args.queryClient,
        seedSong: args.currentSong,
        seedSongs,
        serverId: args.serverId,
        serverType: args.currentSong._serverType,
        waitForSeed: true,
    });
    if (args.allowDuplicates) {
        return ranked.slice(0, args.itemCount);
    }
    return dedupeSongsCrossPlatform(ranked, {
        excludeIds: args.queueSongIdSet,
        excludeKeys,
    }).slice(0, args.itemCount);
};
