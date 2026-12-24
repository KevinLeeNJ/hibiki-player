import type { QueryClient } from '@tanstack/react-query';

import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import {
    recommendAlbums,
    recommendSongs,
} from '/@/renderer/features/recommendation/recommendation-client';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { AUTO_DJ_STRATEGY, type AutoDJStrategy } from '/@/renderer/store/settings.store';
import { shuffle } from '/@/renderer/utils/shuffle';
import { AlbumListSort, type QueueSong, ServerType, SortOrder } from '/@/shared/types/domain-types';

export type AutoDjAlbumCollectArgs = {
    albumStrategy: AutoDJStrategy;
    allowDuplicates: boolean;
    currentSong: QueueSong;
    itemCount: number;
    musicFolderId: string | string[] | undefined;
    onlySimilar: boolean;
    queryClient: QueryClient;
    queueAlbumIdSet: Set<string>;
    serverId: string;
};

export const runAutoDjAlbumIds = async (args: AutoDjAlbumCollectArgs): Promise<string[]> => {
    if (args.currentSong._serverId !== args.serverId) return [];
    if (args.albumStrategy === AUTO_DJ_STRATEGY.LIBRARY_RANDOM) {
        return collectAlbumsLibraryRandom(args);
    }
    return collectAlbumsSimilar(args);
};

const collectAlbumsLibraryRandom = async (args: AutoDjAlbumCollectArgs): Promise<string[]> => {
    const page = await args.queryClient.fetchQuery(
        albumQueries.list({
            query: {
                limit: Math.max(args.itemCount, 1),
                musicFolderId: args.musicFolderId,
                sortBy: AlbumListSort.RANDOM,
                sortOrder: SortOrder.ASC,
                startIndex: 0,
            },
            serverId: args.serverId,
        }),
    );

    const ids = page.items
        .map((album) => album.id)
        .filter(
            (albumId) => albumId && (args.allowDuplicates || !args.queueAlbumIdSet.has(albumId)),
        );
    return shuffle(ids).slice(0, args.itemCount);
};

const collectAlbumsSimilar = async (args: AutoDjAlbumCollectArgs): Promise<string[]> => {
    if (
        args.currentSong._serverType === ServerType.LOCAL &&
        getDesktopBridge()?.hostBridge?.recommendation?.recommendAlbums
    ) {
        const albums = await recommendAlbums({
            limit: Math.max(args.itemCount * 2, args.itemCount),
            musicFolderId: args.musicFolderId,
            onlySimilar: args.onlySimilar,
            profile: 'auto_dj',
            seedSong: args.currentSong,
            serverId: args.serverId,
            serverType: ServerType.LOCAL,
        });
        const picked = albums
            .map((album) => album.id)
            .filter(
                (albumId) =>
                    albumId && (args.allowDuplicates || !args.queueAlbumIdSet.has(albumId)),
            );
        if (picked.length > 0) return picked.slice(0, args.itemCount);
    }

    const ranked = await recommendSongs({
        limit: Math.max(args.itemCount * 5, 25),
        musicFolderId: args.musicFolderId,
        onlySimilar: args.onlySimilar,
        profile: 'auto_dj',
        queryClient: args.queryClient,
        seedSong: args.currentSong,
        serverId: args.serverId,
        serverType: args.currentSong._serverType,
        waitForSeed: true,
    });
    const ids = new Set<string>();
    for (const { albumId } of ranked) {
        if (albumId && (args.allowDuplicates || !args.queueAlbumIdSet.has(albumId))) {
            ids.add(albumId);
        }
        if (ids.size >= args.itemCount) break;
    }
    return [...ids];
};
