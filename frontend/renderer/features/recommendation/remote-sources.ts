import type { AudioFeatures } from '/@/shared/backend/audio';
import type { RecommendProfile } from '/@/shared/backend/recommendation';
import type { StreamingTrack } from '/@/shared/backend/streaming';
import type { QueryClient } from '@tanstack/react-query';

import {
    getMusicStreamingPlatforms,
    mergeSongs,
    parseOnlineSongId,
} from '/@/renderer/features/artists/api/merge-streaming';
import {
    getCachedSongGenres,
    hydrateCachedGenres,
} from '/@/renderer/features/metadata-enrichment/song-genre-cache';
import { getEnabledEnrichmentPlatformsFromStore } from '/@/renderer/features/metadata-enrichment/use-metadata-enrichment';
import {
    readSongFeatures,
    waitForSongFeatures,
} from '/@/renderer/features/player/audio-player/audio-features';
import {
    dedupeSongsCrossPlatform,
    strictSongDedupeKey,
} from '/@/renderer/features/recommendation/dedupe';
import {
    RECOMMEND_PROFILES,
    rerankRemoteCandidates,
} from '/@/renderer/features/recommendation/remote-rerank';
import {
    meaningfulArtist,
    uniqueCandidates,
} from '/@/renderer/features/similar-songs/style-neighbors';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { useSettingsStore } from '/@/renderer/store/settings.store';
import {
    Played,
    ServerType,
    type Song,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';

const QUERY_LIMIT = 100;
const QUERY_OPTIONS = { gcTime: 120_000, retry: false, staleTime: 60_000 };

export interface RemoteRecommendParams {
    artistCooldown?: number;
    excludeKeys?: Iterable<string>;
    excludeTrackIds?: string[];
    genreFilter?: string[];
    includeOnline?: boolean;
    limit: number;
    maxPerAlbum?: number;
    mmrLambda?: number;
    musicFolderId?: string | string[];
    onlySimilar?: boolean;
    profile: RecommendProfile;
    queryClient: QueryClient;
    seedFeatures?: AudioFeatures;
    seedSong?: Song;
    serverId: string;
    serverType: ServerType;
    waitForSeed?: boolean;
}

export async function appendOnlineTracks(
    localSongs: Song[],
    seedSong: Song,
    limit: number,
    excludeTrackIds?: string[],
    excludeKeys?: Iterable<string>,
): Promise<Song[]> {
    const excludeKeySet = new Set<string>();
    if (excludeKeys) {
        for (const key of excludeKeys) {
            if (key) excludeKeySet.add(key);
        }
    }
    const seedKey = strictSongDedupeKey(seedSong);
    if (seedKey) excludeKeySet.add(seedKey);

    const streamingItems = await fetchStreamingSimilarTracks(seedSong, Math.max(limit, 25));
    if (streamingItems.length === 0) {
        return dedupeSongsCrossPlatform(localSongs, {
            excludeIds: excludeTrackIds,
            excludeKeys: excludeKeySet,
        }).slice(0, limit);
    }
    const sourceStatus = await getDesktopBridge()
        ?.hostBridge?.streaming?.userSources?.status()
        .catch(() => undefined);
    const merged = mergeSongs(localSongs, streamingItems, sourceStatus, undefined, true);
    return dedupeSongsCrossPlatform(merged, {
        excludeIds: excludeTrackIds,
        excludeKeys: excludeKeySet,
    }).slice(0, limit);
}

export async function fetchOnlineSimilarSongs(
    seedSong: Song,
    limit: number,
    options?: {
        excludeKeys?: Iterable<string>;
        excludeTrackIds?: Iterable<string>;
        profile?: RecommendProfile;
    },
): Promise<Song[]> {
    const [streamingItems, sourceStatus] = await Promise.all([
        fetchStreamingSimilarTracks(seedSong, Math.max(limit * 3, 20)),
        getDesktopBridge()
            ?.hostBridge?.streaming?.userSources?.status()
            .catch(() => undefined) ?? Promise.resolve(undefined),
    ]);
    if (streamingItems.length === 0) return [];
    const merged = mergeSongs([], streamingItems, sourceStatus, undefined, true);
    const reranked = rerankRemoteCandidates(seedSong, merged, {
        allowCrossServer: true,
        baseScores: buildStreamingRankScores(merged),
        excludeKeys: options?.excludeKeys,
        excludeTrackIds: options?.excludeTrackIds,
        limit,
        profile: options?.profile ?? 'auto_dj',
    });
    const excludeKeySet = new Set<string>(options?.excludeKeys ?? []);
    const seedKey = strictSongDedupeKey(seedSong);
    if (seedKey) excludeKeySet.add(seedKey);
    const deduped = dedupeSongsCrossPlatform(reranked, {
        excludeIds: options?.excludeTrackIds,
        excludeKeys: excludeKeySet,
    }).slice(0, limit);
    void hydrateCachedGenres(deduped, getEnabledEnrichmentPlatformsFromStore());
    return deduped;
}

export async function fetchStreamingSimilarTracks(
    seedSong: Song,
    limit: number,
): Promise<StreamingTrack[]> {
    const streaming = getDesktopBridge()?.hostBridge?.streaming;
    if (!streaming || !seedSong.name?.trim()) return [];
    let onlineSettings: ReturnType<typeof useSettingsStore.getState>['onlineSearch'] | undefined;
    try {
        onlineSettings =
            typeof useSettingsStore?.getState === 'function'
                ? useSettingsStore.getState()?.onlineSearch
                : undefined;
    } catch {
        onlineSettings = undefined;
    }
    const platforms = getMusicStreamingPlatforms(
        onlineSettings?.platforms,
        onlineSettings?.enabled ?? true,
    );
    if (platforms.length === 0) return [];
    const parsed = parseOnlineSongId(seedSong);
    try {
        const res = await streaming.similarSongs({
            album: seedSong.album || undefined,
            artist: seedSong.artistName || seedSong.artists?.[0]?.name || undefined,
            durationMs: seedSong.duration ? Math.round(seedSong.duration) : undefined,
            limit,
            platform: parsed?.platform,
            platforms,
            title: seedSong.name,
            trackId: parsed?.trackId,
        });
        return res?.items ?? [];
    } catch {
        return [];
    }
}

export async function recommendViaRemoteAndRerank(params: RemoteRecommendParams): Promise<Song[]> {
    const {
        includeOnline = false,
        limit,
        onlySimilar = true,
        profile,
        queryClient,
        seedSong,
        serverId,
        serverType,
    } = params;
    const enabledPlatforms = getEnabledEnrichmentPlatformsFromStore();
    if (
        seedSong &&
        (!seedSong.genres || seedSong.genres.length === 0) &&
        enabledPlatforms.length > 0
    ) {
        await hydrateCachedGenres([seedSong], enabledPlatforms);
    }

    const baseScores = new Map<string, number>();
    const serverSimilarPromise =
        seedSong && serverType !== ServerType.LOCAL
            ? queryClient
                  .fetchQuery(
                      songsQueries.similar({
                          options: QUERY_OPTIONS,
                          query: {
                              count: Math.max(50, limit),
                              musicFolderId: params.musicFolderId,
                              songId: seedSong.id,
                          },
                          serverId,
                      }),
                  )
                  .catch(() => [])
            : Promise.resolve<Song[]>([]);
    const streamingPromise =
        includeOnline && seedSong
            ? fetchStreamingSimilarTracks(seedSong, 25)
            : Promise.resolve<StreamingTrack[]>([]);
    const shouldSampleNow = serverType === ServerType.LOCAL;
    const initialSamplePromise = shouldSampleNow
        ? sampleLibraryCandidates(params).catch(() => [])
        : Promise.resolve<Song[]>([]);

    const [serverSimilarRaw, streamingItems, initialSample] = await Promise.all([
        serverSimilarPromise,
        streamingPromise,
        initialSamplePromise,
    ]);
    const validServerSimilar = (serverSimilarRaw ?? []).filter(
        (song) => song.id && song.id !== seedSong?.id && !song.missing,
    );
    recordRankScores(baseScores, validServerSimilar, 1.0);

    const needSample = shouldSampleNow || validServerSimilar.length === 0;
    const sampled = shouldSampleNow
        ? initialSample
        : needSample
          ? await sampleLibraryCandidates(params).catch(() => [])
          : [];
    const rawPool = [...validServerSimilar, ...sampled];
    const pool = seedSong ? [...uniqueCandidates(seedSong, rawPool).values()] : rawPool;

    if (streamingItems.length > 0) applyStreamingBoosts(baseScores, pool, streamingItems);
    if (enabledPlatforms.length > 0 && seedSong && pool.length > 0) {
        await hydrateCachedGenres([seedSong, ...pool], enabledPlatforms);
    }

    const audioFeatures = await loadAudioFeatures(
        seedSong,
        pool,
        params.seedFeatures,
        params.waitForSeed,
    );
    const excludeKeySet = new Set<string>(params.excludeKeys ?? []);
    const seedKey = strictSongDedupeKey(seedSong);
    if (seedKey) excludeKeySet.add(seedKey);

    const preset = RECOMMEND_PROFILES[profile];
    const rankedLibrary = rerankRemoteCandidates(seedSong, pool, {
        artistCooldown: params.artistCooldown ?? preset.artistCooldown,
        audioFeatures,
        baseScores,
        excludeKeys: excludeKeySet,
        excludeTrackIds: params.excludeTrackIds,
        limit,
        maxPerAlbum: params.maxPerAlbum ?? preset.maxPerAlbum,
        mmrLambda: params.mmrLambda ?? preset.mmrLambda,
        onlySimilar: needSample ? onlySimilar : false,
        profile,
    });

    if (!includeOnline || streamingItems.length === 0) return rankedLibrary;
    const sourceStatus = await getDesktopBridge()
        ?.hostBridge?.streaming?.userSources?.status()
        .catch(() => undefined);
    const merged = mergeSongs(rankedLibrary, streamingItems, sourceStatus, undefined, true);
    return dedupeSongsCrossPlatform(merged, {
        excludeIds: params.excludeTrackIds,
        excludeKeys: excludeKeySet,
    }).slice(0, limit);
}

function applyStreamingBoosts(
    scores: Map<string, number>,
    pool: Song[],
    streamingItems: StreamingTrack[],
): void {
    const keyScores = new Map<string, number>();
    streamingItems.forEach((track, idx) => {
        const key = strictSongDedupeKey(track);
        if (key && !keyScores.has(key)) keyScores.set(key, Math.max(0.35, 1 - idx * 0.03));
    });
    for (const song of pool) {
        const key = strictSongDedupeKey(song);
        const boost = key ? keyScores.get(key) : undefined;
        if (boost && boost > (scores.get(song.id) ?? 0)) scores.set(song.id, boost);
    }
}

function buildStreamingRankScores(songs: Song[]): Map<string, number> {
    const scores = new Map<string, number>();
    songs.forEach((song, idx) => {
        if (song.id && !scores.has(song.id)) scores.set(song.id, Math.max(0.35, 1 - idx * 0.03));
    });
    return scores;
}

async function loadAudioFeatures(
    seedSong: Song | undefined,
    pool: Song[],
    seedFeatures?: AudioFeatures,
    waitForSeed?: boolean,
): Promise<Map<string, AudioFeatures>> {
    if (!seedSong || pool.length === 0) return new Map();
    const audio = await readSongFeatures(seedFeatures ? pool : [seedSong, ...pool]);
    if (waitForSeed && !seedFeatures && audio.size > 0 && !audio.has(seedSong.id)) {
        seedFeatures = await waitForSongFeatures(seedSong);
    }
    if (seedFeatures) audio.set(seedSong.id, seedFeatures);
    return audio;
}

function recordRankScores(scores: Map<string, number>, songs: Song[], baseWeight: number): void {
    songs.forEach((song, idx) => {
        if (!song.id) return;
        const score = baseWeight * Math.max(0.4, 1 - idx * 0.02);
        if (score > (scores.get(song.id) ?? 0)) scores.set(song.id, score);
    });
}

async function sampleLibraryCandidates(params: RemoteRecommendParams): Promise<Song[]> {
    const { musicFolderId, queryClient, seedSong, serverId, serverType } = params;
    const requests = [
        queryClient.fetchQuery(
            songsQueries.random({
                options: QUERY_OPTIONS,
                query: { limit: QUERY_LIMIT, musicFolderId, played: Played.All },
                serverId,
            }),
        ),
    ];

    const genreName =
        params.genreFilter?.[0] ??
        (seedSong
            ? (seedSong.genres?.[0]?.name ?? getCachedSongGenres(seedSong)[0]?.name)
            : undefined);
    const genreId =
        params.genreFilter?.[0] ??
        (seedSong ? (seedSong.genres?.[0]?.id ?? getCachedSongGenres(seedSong)[0]?.id) : undefined);

    if (genreName) {
        if (serverType === ServerType.LOCAL) {
            requests.push(
                queryClient.fetchQuery(
                    songsQueries.list({
                        options: QUERY_OPTIONS,
                        query: {
                            genreIds: [genreName],
                            limit: QUERY_LIMIT,
                            musicFolderId,
                            sortBy: SongListSort.RANDOM,
                            sortOrder: SortOrder.ASC,
                            startIndex: 0,
                        },
                        serverId,
                    }),
                ),
            );
        } else if (genreId) {
            requests.push(
                queryClient.fetchQuery(
                    songsQueries.random({
                        options: QUERY_OPTIONS,
                        query: {
                            genre: { id: genreId, name: genreName },
                            limit: QUERY_LIMIT,
                            musicFolderId,
                            played: Played.All,
                        },
                        serverId,
                    }),
                ),
            );
        }
    }

    const albumArtist = seedSong?.albumArtists?.find(({ name }) => meaningfulArtist(name));
    const artist = albumArtist ?? seedSong?.artists?.find(({ name }) => meaningfulArtist(name));
    if (artist?.id && serverType !== ServerType.SUBSONIC) {
        const filter = albumArtist ? { albumArtistIds: [artist.id] } : { artistIds: [artist.id] };
        requests.push(
            queryClient.fetchQuery(
                songsQueries.list({
                    options: QUERY_OPTIONS,
                    query: {
                        ...filter,
                        limit: QUERY_LIMIT,
                        musicFolderId,
                        sortBy: SongListSort.RANDOM,
                        sortOrder: SortOrder.ASC,
                        startIndex: 0,
                    },
                    serverId,
                }),
            ),
        );
    }

    const settled = await Promise.allSettled(requests);
    return settled.flatMap((entry) =>
        entry.status === 'fulfilled' ? entry.value.items.slice(0, QUERY_LIMIT) : [],
    );
}
