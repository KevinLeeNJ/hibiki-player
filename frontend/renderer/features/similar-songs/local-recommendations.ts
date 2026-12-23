import type { AudioFeatures } from '/@/shared/backend/audio';
import type { QueryClient } from '@tanstack/react-query';

import { meaningfulArtist, styleNeighbors, uniqueCandidates } from './style-neighbors';

import {
    readSongFeatures,
    waitForSongFeatures,
} from '/@/renderer/features/player/audio-player/audio-features';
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
    seedFeatures?: AudioFeatures;
    waitForSeed?: boolean;
};

const limit = 100;
const options = { gcTime: 120_000, retry: false, staleTime: 60_000 };

export async function fullScreenRecommendations(args: RecommendationArgs, count = 50) {
    const { currentSong, queryClient } = args;
    if (currentSong._serverType !== ServerType.LOCAL) {
        const results = await queryClient
            .fetchQuery(
                songsQueries.similar({
                    options,
                    query: {
                        count: Math.max(50, count),
                        musicFolderId: args.musicFolderId,
                        songId: currentSong.id,
                    },
                    serverId: currentSong._serverId,
                }),
            )
            .catch(() => []);
        const pool = uniqueCandidates(currentSong, results ?? []);
        // Server matches carry their own evidence even when local features are absent.
        if (pool.size) return (await rank(args, pool, false)).slice(0, count);
    }
    return (await localRecommendations(args)).slice(0, count);
}

export async function localRecommendations(args: RecommendationArgs): Promise<Song[]> {
    const { currentSong, onlySimilar } = args;
    const pool = uniqueCandidates(currentSong, await sample(args));
    return rank(args, pool, onlySimilar);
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

async function rank(
    { currentSong, seedFeatures, waitForSeed }: RecommendationArgs,
    pool: Map<string, Song>,
    strict: boolean,
) {
    if (!pool.size) return [];
    const audio = await readSongFeatures(
        seedFeatures ? [...pool.values()] : [currentSong, ...pool.values()],
    );
    if (waitForSeed && !seedFeatures && audio.size && !audio.has(currentSong.id)) {
        seedFeatures = await waitForSongFeatures(currentSong);
    }
    if (seedFeatures) audio.set(currentSong.id, seedFeatures);
    return styleNeighbors(currentSong, pool, strict, audio);
}

async function sample(args: RecommendationArgs) {
    const { currentSong } = args;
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
    const albumArtist = currentSong.albumArtists?.find(({ name }) => meaningfulArtist(name));
    const artist = albumArtist ?? currentSong.artists?.find(({ name }) => meaningfulArtist(name));
    if (artist?.id && currentSong._serverType !== ServerType.SUBSONIC) {
        const filter = albumArtist ? { albumArtistIds: [artist.id] } : { artistIds: [artist.id] };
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
    return pool;
}
