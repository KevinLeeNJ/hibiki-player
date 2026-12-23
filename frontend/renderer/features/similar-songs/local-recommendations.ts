import type { QueryClient } from '@tanstack/react-query';

import { styleNeighbors } from './style-neighbors';

import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import {
    Played,
    ServerType,
    type Song,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';

type RecommendationArgs = {
    currentSong: Song;
    musicFolderId?: string | string[];
    onlySimilar: boolean;
    queryClient: QueryClient;
};

const limit = 100;
const options = { gcTime: 120_000, retry: false, staleTime: 60_000 };

export async function localRecommendations(args: RecommendationArgs): Promise<Song[]> {
    const { currentSong, onlySimilar } = args;
    const requests = [randomSample(args)];
    const genre = currentSong.genres?.[0];
    if (genre) {
        requests.push(
            currentSong._serverType === ServerType.LOCAL
                ? filteredSample(args, { genreIds: [genre.name] })
                : randomSample(args, { id: genre.id, name: genre.name }),
        );
    }
    // Subsonic expands artist filters into one request per album and ignores folder scope.
    const artist = currentSong.albumArtists?.[0] ?? currentSong.artists?.[0];
    if (artist?.id && currentSong._serverType !== ServerType.SUBSONIC) {
        const filter = currentSong.albumArtists?.length
            ? { albumArtistIds: [artist.id] }
            : { artistIds: [artist.id] };
        requests.push(filteredSample(args, filter));
    }
    const samples = await Promise.allSettled(requests);
    const pool = samples.flatMap((sample) =>
        sample.status === 'fulfilled' ? sample.value.items.slice(0, limit) : [],
    );
    if (!pool.length) {
        const failure = samples.find((sample) => sample.status === 'rejected');
        if (failure) throw failure.reason;
    }
    return styleNeighbors(currentSong, pool, onlySimilar);
}

function filteredSample(
    { currentSong, musicFolderId, queryClient }: RecommendationArgs,
    filter: { albumArtistIds: string[] } | { artistIds: string[] } | { genreIds: string[] },
) {
    return queryClient.fetchQuery(
        songsQueries.list({
            options,
            query: {
                ...filter,
                limit,
                musicFolderId,
                sortBy: SongListSort.RANDOM,
                sortOrder: SortOrder.ASC,
                startIndex: 0,
            },
            serverId: currentSong._serverId,
        }),
    );
}

function randomSample(
    { currentSong, musicFolderId, queryClient }: RecommendationArgs,
    genre?: { id: string; name: string },
) {
    return queryClient.fetchQuery(
        songsQueries.random({
            options,
            query: { genre, limit, musicFolderId, played: Played.All },
            serverId: currentSong._serverId,
        }),
    );
}
