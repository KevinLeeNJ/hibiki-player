import type { AudioFeatures } from '/@/shared/backend/audio';
import type { QueryClient } from '@tanstack/react-query';

import { recommendSongs } from '/@/renderer/features/recommendation/recommendation-client';
import { type Song } from '/@/shared/types/domain-types';

type RecommendationArgs = {
    currentSong: Song;
    includeOnline?: boolean;
    musicFolderId?: string | string[];
    onlySimilar: boolean;
    queryClient: QueryClient;
    seedFeatures?: AudioFeatures;
    waitForSeed?: boolean;
};

export async function fullScreenRecommendations(
    args: RecommendationArgs,
    count = 50,
): Promise<Song[]> {
    return recommendSongs({
        includeOnline: args.includeOnline ?? false,
        limit: count,
        musicFolderId: args.musicFolderId,
        onlySimilar: args.onlySimilar,
        profile: 'related',
        queryClient: args.queryClient,
        seedFeatures: args.seedFeatures,
        seedSong: args.currentSong,
        serverId: args.currentSong._serverId,
        serverType: args.currentSong._serverType,
        waitForSeed: args.waitForSeed,
    });
}
