import type { AudioFeatures } from '/@/shared/backend/audio';
import type {
    RecommendProfile,
    RecommendWeightsAndConstraints,
} from '/@/shared/backend/recommendation';
import type { QueryClient } from '@tanstack/react-query';

import { api } from '/@/renderer/api';
import {
    normalizeLocalAlbum,
    normalizeLocalSong,
    type RawLocalAlbum,
    type RawLocalTrack,
} from '/@/renderer/api/local/local-normalize';
import {
    dedupeSongsCrossPlatform,
    strictSongDedupeKey,
} from '/@/renderer/features/recommendation/dedupe';
import {
    appendOnlineTracks,
    fetchOnlineSimilarSongs,
    recommendViaRemoteAndRerank,
} from '/@/renderer/features/recommendation/remote-sources';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { useSettingsStore } from '/@/renderer/store/settings.store';
import {
    type Album,
    AlbumListSort,
    type Genre,
    LibraryItem,
    ServerType,
    type Song,
    SortOrder,
} from '/@/shared/types/domain-types';

const CLOUD_SERVER_TYPES = new Set<ServerType>([
    ServerType.JELLYFIN,
    ServerType.NAVIDROME,
    ServerType.SUBSONIC,
]);
const MAX_REMOTE_DETAIL_LOOKUPS = 12;

export interface RecommendAlbumsParams {
    excludeTrackIds?: string[];
    genreFilter?: string[];
    languageFilter?: string[];
    limit: number;
    musicFolderId?: string | string[];
    onlySimilar?: boolean;
    overrides?: Partial<RecommendWeightsAndConstraints>;
    profile: RecommendProfile;
    seedSong?: Song;
    seedTrackIds?: string[];
    serverId: string;
    serverType: ServerType;
    signal?: AbortSignal;
    startIndex?: number;
}

export interface RecommendSongsParams {
    excludeKeys?: string[];
    excludeTrackIds?: string[];
    genreFilter?: string[];
    includeOnline?: boolean;
    languageFilter?: string[];
    limit: number;
    musicFolderId?: string | string[];
    onlySimilar?: boolean;
    overrides?: Partial<RecommendWeightsAndConstraints>;
    profile: RecommendProfile;
    queryClient: QueryClient;
    seedFeatures?: AudioFeatures;
    seedSong?: Song;
    seedSongs?: Song[];
    seedTrackIds?: string[];
    serverId: string;
    serverType: ServerType;
    waitForSeed?: boolean;
}

export { fetchOnlineSimilarSongs };

const SPECIAL_GENRE_LABELS: Record<string, string> = {
    acg: 'ACG',
    'alt-rock': 'Alternative Rock',
    alt_rock: 'Alternative Rock',
    'c-pop': 'C-Pop',
    c_pop: 'C-Pop',
    cpop: 'C-Pop',
    dnb: 'Drum & Bass',
    'drum-and-bass': 'Drum & Bass',
    drum_and_bass: 'Drum & Bass',
    edm: 'EDM',
    'hip-hop': 'Hip-Hop',
    hip_hop: 'Hip-Hop',
    hiphop: 'Hip-Hop',
    'j-pop': 'J-Pop',
    j_pop: 'J-Pop',
    jpop: 'J-Pop',
    'k-pop': 'K-Pop',
    k_pop: 'K-Pop',
    kpop: 'K-Pop',
    'lo-fi': 'Lo-Fi',
    lo_fi: 'Lo-Fi',
    lofi: 'Lo-Fi',
    ost: 'OST',
    'r&b': 'R&B',
    r_and_b: 'R&B',
    rnb: 'R&B',
};

export function formatGenreLabel(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    const lower = trimmed.toLowerCase();
    if (SPECIAL_GENRE_LABELS[lower]) return SPECIAL_GENRE_LABELS[lower];
    return trimmed
        .split(/[\s_]+/)
        .filter(Boolean)
        .map((segment) =>
            segment
                .split('-')
                .map((part) => (part ? part[0].toUpperCase() + part.slice(1).toLowerCase() : ''))
                .join('-'),
        )
        .join(' ');
}

export async function getRecommendationGenres(
    serverId: string,
    serverType: ServerType = ServerType.LOCAL,
): Promise<Genre[]> {
    const bridge = getDesktopBridge()?.hostBridge?.recommendation;
    if (!bridge || !serverId) return [];
    try {
        const res = await bridge.genres({ libraryId: serverId });
        const genres: Genre[] = [];
        for (const item of res.items ?? []) {
            const id = (item?.id ?? item?.genreId ?? '').trim();
            const name = (item?.name ?? '').trim() || (id ? formatGenreLabel(id) : '');
            if (!id || !name) continue;
            genres.push({
                _itemType: LibraryItem.GENRE,
                _serverId: serverId,
                _serverType: serverType,
                albumCount: item.albumCount ?? null,
                id,
                imageId: null,
                imageUrl: null,
                name,
                songCount: item.songCount ?? item.trackCount ?? null,
            });
        }
        return genres;
    } catch {
        return [];
    }
}

export async function recommendAlbums(params: RecommendAlbumsParams): Promise<Album[]> {
    const { limit, profile, serverId, serverType } = params;
    const recBridge = getDesktopBridge()?.hostBridge?.recommendation;

    if (serverType === ServerType.LOCAL && recBridge) {
        try {
            const res = await recBridge.recommendAlbums({
                excludeTrackIds: params.excludeTrackIds,
                genreFilter: params.genreFilter,
                languageFilter: params.languageFilter,
                libraryId: serverId,
                limit,
                onlySimilar: params.onlySimilar,
                overrides: params.overrides,
                profile,
                seedTrackIds: collectSeedIds(params.seedSong, undefined, params.seedTrackIds),
            });
            return orderAlbumsFromResponse(res.items, res.albums as RawLocalAlbum[], serverId);
        } catch {
            // Fall through to random album fallback when backend RPC is unavailable.
        }
    }

    let cloudRecAlbums: Album[] = [];
    if (isCloudServerType(serverType) && isLocalRecommendationEnabled() && recBridge) {
        try {
            const res = await recBridge.recommendAlbums({
                excludeTrackIds: params.excludeTrackIds,
                genreFilter: params.genreFilter,
                languageFilter: params.languageFilter,
                libraryId: serverId,
                limit,
                onlySimilar: params.onlySimilar,
                overrides: params.overrides,
                profile,
                seedTrackIds: collectSeedIds(params.seedSong, undefined, params.seedTrackIds),
            });
            cloudRecAlbums = await resolveCloudAlbums(
                res.items,
                res.albums,
                serverId,
                limit,
                params.signal,
            );
            if (cloudRecAlbums.length >= limit) {
                return cloudRecAlbums.slice(0, limit);
            }
        } catch {
            // Fall through to random album fallback when backend RPC is unavailable.
        }
    }

    const res = await api.controller.getAlbumList({
        apiClientProps: { serverId, signal: params.signal },
        query: {
            limit,
            musicFolderId: params.musicFolderId,
            sortBy: AlbumListSort.RANDOM,
            sortOrder: SortOrder.DESC,
            startIndex: params.startIndex ?? 0,
        },
    });
    if (cloudRecAlbums.length === 0) return res.items;
    return dedupeById([...cloudRecAlbums, ...res.items]).slice(0, limit);
}

export async function recommendSongs(params: RecommendSongsParams): Promise<Song[]> {
    const { limit, profile, serverId, serverType } = params;
    const recBridge = getDesktopBridge()?.hostBridge?.recommendation;
    const excludeKeySet = new Set<string>(params.excludeKeys?.filter(Boolean) ?? []);
    const seedKey = strictSongDedupeKey(params.seedSong);
    if (seedKey) excludeKeySet.add(seedKey);
    const effectiveExcludeKeys = [...excludeKeySet];

    if (serverType === ServerType.LOCAL && recBridge) {
        try {
            const res = await recBridge.recommendSongs({
                excludeTrackIds: params.excludeTrackIds,
                genreFilter: params.genreFilter,
                languageFilter: params.languageFilter,
                libraryId: serverId,
                limit,
                onlySimilar: params.onlySimilar,
                overrides: params.overrides,
                profile,
                seedTrackIds: collectSeedIds(
                    params.seedSong,
                    params.seedSongs,
                    params.seedTrackIds,
                ),
            });
            const localSongs = dedupeSongsCrossPlatform(
                orderTracksFromResponse(res.items, res.tracks as RawLocalTrack[], serverId),
                { excludeIds: params.excludeTrackIds, excludeKeys: excludeKeySet },
            );
            if (!params.includeOnline || !params.seedSong || localSongs.length >= limit) {
                return localSongs.slice(0, limit);
            }
            return appendOnlineTracks(
                localSongs,
                params.seedSong,
                limit,
                params.excludeTrackIds,
                effectiveExcludeKeys,
            );
        } catch {
            // Fall through to remote/query rerank when backend RPC is unavailable.
        }
    }

    let cloudRecSongs: Song[] = [];
    if (isCloudServerType(serverType) && isLocalRecommendationEnabled() && recBridge) {
        try {
            const res = await recBridge.recommendSongs({
                excludeTrackIds: params.excludeTrackIds,
                genreFilter: params.genreFilter,
                languageFilter: params.languageFilter,
                libraryId: serverId,
                limit,
                onlySimilar: params.onlySimilar,
                overrides: params.overrides,
                profile,
                seedTrackIds: collectSeedIds(
                    params.seedSong,
                    params.seedSongs,
                    params.seedTrackIds,
                ),
            });
            cloudRecSongs = dedupeSongsCrossPlatform(
                await resolveCloudSongs(res.items, res.tracks, params.queryClient, serverId, limit),
                { excludeIds: params.excludeTrackIds, excludeKeys: excludeKeySet },
            );
            if (cloudRecSongs.length >= limit) {
                return cloudRecSongs.slice(0, limit);
            }
        } catch {
            // Fall through to remote/query rerank when backend RPC is unavailable.
        }
    }

    const backfillExclude =
        cloudRecSongs.length > 0
            ? [...(params.excludeTrackIds ?? []), ...cloudRecSongs.map((s) => s.id)]
            : params.excludeTrackIds;

    const remoteSongs = await recommendViaRemoteAndRerank({
        artistCooldown: params.overrides?.artistCooldown,
        excludeKeys: effectiveExcludeKeys,
        excludeTrackIds: backfillExclude,
        genreFilter: params.genreFilter,
        includeOnline: params.includeOnline,
        limit: Math.max(1, limit - cloudRecSongs.length),
        maxPerAlbum: params.overrides?.maxPerAlbum,
        mmrLambda: params.overrides?.mmrLambda,
        musicFolderId: params.musicFolderId,
        onlySimilar: params.onlySimilar,
        profile,
        queryClient: params.queryClient,
        seedFeatures: params.seedFeatures,
        seedSong: params.seedSong,
        serverId,
        serverType,
        waitForSeed: params.waitForSeed,
    });

    const combined = cloudRecSongs.length === 0 ? remoteSongs : [...cloudRecSongs, ...remoteSongs];
    return dedupeSongsCrossPlatform(combined, {
        excludeIds: params.excludeTrackIds,
        excludeKeys: excludeKeySet,
    }).slice(0, limit);
}

function collectCachedSongsById(queryClient: QueryClient, serverId: string): Map<string, Song> {
    const byId = new Map<string, Song>();
    const addSong = (candidate: unknown) => {
        if (
            candidate &&
            typeof candidate === 'object' &&
            '_itemType' in candidate &&
            (candidate as Song)._itemType === LibraryItem.SONG &&
            (candidate as Song)._serverId === serverId &&
            (candidate as Song).id
        ) {
            const song = candidate as Song;
            if (!byId.has(song.id)) byId.set(song.id, song);
        }
    };
    for (const query of queryClient.getQueryCache().getAll()) {
        const data = query.state.data;
        if (!data) continue;
        if (Array.isArray(data)) {
            for (const item of data) addSong(item);
        } else if (typeof data === 'object') {
            addSong(data);
            const items = (data as { items?: unknown; songs?: unknown }).items;
            if (Array.isArray(items)) for (const item of items) addSong(item);
            const songs = (data as { songs?: unknown }).songs;
            if (Array.isArray(songs)) for (const item of songs) addSong(item);
        }
    }
    return byId;
}

function collectSeedIds(
    seedSong?: Song,
    seedSongs?: Song[],
    explicit?: string[],
): string[] | undefined {
    const ids = new Set<string>();
    for (const id of explicit ?? []) if (id) ids.add(id);
    if (seedSong?.id) ids.add(seedSong.id);
    for (const song of seedSongs ?? []) if (song.id) ids.add(song.id);
    return ids.size > 0 ? [...ids] : undefined;
}

function dedupeById<T extends { id: string }>(items: T[]): T[] {
    const seen = new Set<string>();
    const result: T[] = [];
    for (const item of items) {
        if (!item?.id || seen.has(item.id)) continue;
        seen.add(item.id);
        result.push(item);
    }
    return result;
}

function isCloudServerType(serverType: ServerType): boolean {
    return CLOUD_SERVER_TYPES.has(serverType);
}

function isLocalRecommendationEnabled(): boolean {
    try {
        return Boolean(
            typeof useSettingsStore?.getState === 'function' &&
            useSettingsStore.getState()?.localRecommendation?.enabled,
        );
    } catch {
        return false;
    }
}

function orderAlbumsFromResponse(
    items: Array<{ albumId: string }>,
    rawAlbums: RawLocalAlbum[],
    serverId: string,
): Album[] {
    const byId = new Map(rawAlbums.map((raw) => [raw.id, normalizeLocalAlbum(raw, serverId)]));
    if (items.length === 0) return [...byId.values()];
    const ordered: Album[] = [];
    for (const item of items) {
        const album = byId.get(item.albumId);
        if (album) ordered.push(album);
    }
    return ordered.length > 0 ? ordered : [...byId.values()];
}

function orderTracksFromResponse(
    items: Array<{ trackId: string }>,
    rawTracks: RawLocalTrack[],
    serverId: string,
): Song[] {
    const byId = new Map(rawTracks.map((raw) => [raw.id, normalizeLocalSong(raw, serverId)]));
    if (items.length === 0) return [...byId.values()];
    const ordered: Song[] = [];
    for (const item of items) {
        const song = byId.get(item.trackId);
        if (song) ordered.push(song);
    }
    return ordered.length > 0 ? ordered : [...byId.values()];
}

async function resolveCloudAlbums(
    items: Array<{ albumId: string }>,
    rawAlbums: unknown[],
    serverId: string,
    limit: number,
    signal?: AbortSignal,
): Promise<Album[]> {
    if (items.length === 0) return [];
    const byId = new Map<string, Album>();
    for (const candidate of rawAlbums ?? []) {
        if (
            candidate &&
            typeof candidate === 'object' &&
            '_itemType' in candidate &&
            (candidate as Album)._itemType === LibraryItem.ALBUM &&
            (candidate as Album).id
        ) {
            byId.set((candidate as Album).id, candidate as Album);
        }
    }

    const wantedIds = items.slice(0, limit).map((i) => i.albumId);
    const missingIds = wantedIds.filter((id) => !byId.has(id)).slice(0, MAX_REMOTE_DETAIL_LOOKUPS);
    if (missingIds.length > 0 && typeof api.controller.getAlbumDetail === 'function') {
        const settled = await Promise.allSettled(
            missingIds.map((id) =>
                api.controller.getAlbumDetail({
                    apiClientProps: { serverId, signal },
                    query: { id },
                }),
            ),
        );
        for (const entry of settled) {
            if (entry.status === 'fulfilled' && entry.value?.id) {
                byId.set(entry.value.id, entry.value);
            }
        }
    }

    const ordered: Album[] = [];
    for (const id of wantedIds) {
        const album = byId.get(id);
        if (album) ordered.push(album);
    }
    return ordered;
}

async function resolveCloudSongs(
    items: Array<{ trackId: string }>,
    rawTracks: unknown[],
    queryClient: QueryClient,
    serverId: string,
    limit: number,
): Promise<Song[]> {
    if (items.length === 0) return [];
    const byId = collectCachedSongsById(queryClient, serverId);
    for (const candidate of rawTracks ?? []) {
        if (
            candidate &&
            typeof candidate === 'object' &&
            '_itemType' in candidate &&
            (candidate as Song)._itemType === LibraryItem.SONG &&
            (candidate as Song).id
        ) {
            byId.set((candidate as Song).id, candidate as Song);
        }
    }

    const wantedIds = items.slice(0, limit).map((i) => i.trackId);
    const missingIds = wantedIds.filter((id) => !byId.has(id)).slice(0, MAX_REMOTE_DETAIL_LOOKUPS);
    if (missingIds.length > 0 && typeof api.controller.getSongDetail === 'function') {
        const settled = await Promise.allSettled(
            missingIds.map((id) =>
                api.controller.getSongDetail({
                    apiClientProps: { serverId },
                    query: { id },
                }),
            ),
        );
        for (const entry of settled) {
            if (entry.status === 'fulfilled' && entry.value?.id) {
                byId.set(entry.value.id, entry.value);
            }
        }
    }

    const ordered: Song[] = [];
    for (const id of wantedIds) {
        const song = byId.get(id);
        if (song) ordered.push(song);
    }
    return ordered;
}
