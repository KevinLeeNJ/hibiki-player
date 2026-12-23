import type { QueryClient } from '@tanstack/react-query';

import { localRecommendations } from '/@/renderer/features/similar-songs/local-recommendations';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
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
    serverId: string;
    songStrategy: AutoDJStrategy;
};

export const runAutoDjSongs = async (args: AutoDjSongCollectArgs): Promise<Song[]> => {
    if (args.currentSong._serverId !== args.serverId) return [];
    switch (args.songStrategy) {
        case AUTO_DJ_STRATEGY.LIBRARY_RANDOM: {
            return collectSongsLibraryRandom(args);
        }
        default: {
            return collectSongsSimilar(args);
        }
    }
};

const collectSongsLibraryRandom = async (args: AutoDjSongCollectArgs): Promise<Song[]> => {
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

    const pool = randomSongs.items.filter(
        (song) => args.allowDuplicates || !args.queueSongIdSet.has(song.id),
    );
    const shuffled = shuffleInPlace(pool);
    return shuffled.slice(0, args.itemCount);
};

const collectSongsSimilar = async (args: AutoDjSongCollectArgs): Promise<Song[]> => {
    const ranked = await localRecommendations({ ...args, waitForSeed: true });
    return ranked
        .filter((song) => args.allowDuplicates || !args.queueSongIdSet.has(song.id))
        .slice(0, args.itemCount);
};
