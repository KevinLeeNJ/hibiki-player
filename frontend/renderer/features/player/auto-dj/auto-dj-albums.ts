import type { QueryClient } from '@tanstack/react-query';

import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { localRecommendations } from '/@/renderer/features/similar-songs/local-recommendations';
import { AUTO_DJ_STRATEGY, type AutoDJStrategy } from '/@/renderer/store/settings.store';
import { shuffle } from '/@/renderer/utils/shuffle';
import { AlbumListSort, type QueueSong, SortOrder } from '/@/shared/types/domain-types';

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
    switch (args.albumStrategy) {
        case AUTO_DJ_STRATEGY.LIBRARY_RANDOM: {
            return collectAlbumsLibraryRandom(args);
        }
        default: {
            return collectAlbumsSimilar(args);
        }
    }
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
    const ranked = await localRecommendations({ ...args, waitForSeed: true });
    const ids = new Set<string>();
    for (const { albumId } of ranked) {
        if (albumId && (args.allowDuplicates || !args.queueAlbumIdSet.has(albumId))) {
            ids.add(albumId);
        }
        if (ids.size >= args.itemCount) break;
    }
    return [...ids];
};
