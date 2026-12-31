import type { AudioFeatures } from '/@/shared/backend/audio';
import type { RecommendRequest } from '/@/shared/backend/recommendation';
import type { QueryClient } from '@tanstack/react-query';

import i18n from '/@/i18n/i18n';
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
import { formatGenreLabel as formatLocalizedGenre } from '/@/renderer/hooks/use-genre-label';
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

export interface RecommendAlbumsParams extends RecommendationParams {
    signal?: AbortSignal;
    startIndex?: number;
}

export interface RecommendSongsParams extends RecommendationParams {
    excludeKeys?: string[];
    includeOnline?: boolean;
    queryClient: QueryClient;
    seedFeatures?: AudioFeatures;
    seedSongs?: Song[];
    waitForSeed?: boolean;
}

interface RecommendationParams extends Omit<RecommendRequest, 'libraryId'> {
    musicFolderId?: string | string[];
    seedSong?: Song;
    serverId: string;
    serverType: ServerType;
}

export { fetchOnlineSimilarSongs };

export function formatGenreLabel(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (typeof i18n?.t === 'function') {
        return formatLocalizedGenre(trimmed, i18n.t.bind(i18n));
    }
    return trimmed
        .split(/[\s_-]+/)
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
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
    const { limit, serverId, serverType, signal } = params;
    const bridge = recommendationBridge(serverType);
    let cloudRecAlbums: Album[] = [];
    if (bridge) {
        try {
            const res = await bridge.recommendAlbums(recommendationRequest(params));
            if (serverType === ServerType.LOCAL) {
                const raw = res.albums as RawLocalAlbum[];
                return orderedLocalItems(
                    res.items.map((i) => i.albumId),
                    raw,
                    (album) => normalizeLocalAlbum(album, serverId),
                );
            }
            cloudRecAlbums = await resolveCloudItems<Album>(
                res.items.slice(0, limit).map((i) => i.albumId),
                res.albums,
                LibraryItem.ALBUM,
                () => new Map(),
                (id) =>
                    api.controller.getAlbumDetail?.({
                        apiClientProps: { serverId, signal },
                        query: { id },
                    }),
            );
            if (cloudRecAlbums.length >= limit) {
                return cloudRecAlbums.slice(0, limit);
            }
        } catch {
            // Fall through to random album fallback when backend RPC is unavailable.
        }
    }

    const res = await api.controller.getAlbumList({
        apiClientProps: { serverId, signal },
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
    const { excludeTrackIds, limit, overrides, seedSong, serverId, serverType } = params;
    const bridge = recommendationBridge(serverType);
    const excludeKeys = new Set(params.excludeKeys?.filter(Boolean));
    const seedKey = strictSongDedupeKey(seedSong);
    if (seedKey) excludeKeys.add(seedKey);
    const exclusions = { excludeIds: excludeTrackIds, excludeKeys };
    let cloudRecSongs: Song[] = [];
    if (bridge) {
        try {
            const res = await bridge.recommendSongs(
                recommendationRequest(params, params.seedSongs),
            );
            if (serverType === ServerType.LOCAL) {
                const raw = res.tracks as RawLocalTrack[];
                const songs = orderedLocalItems(
                    res.items.map((i) => i.trackId),
                    raw,
                    (track) => normalizeLocalSong(track, serverId),
                );
                const local = dedupeSongsCrossPlatform(songs, exclusions);
                if (!params.includeOnline || !seedSong || local.length >= limit) {
                    return local.slice(0, limit);
                }
                return appendOnlineTracks(local, seedSong, limit, excludeTrackIds, excludeKeys);
            }
            const songs = await resolveCloudItems<Song>(
                res.items.slice(0, limit).map((i) => i.trackId),
                res.tracks,
                LibraryItem.SONG,
                () => collectCachedSongsById(params.queryClient, serverId),
                (id) =>
                    api.controller.getSongDetail?.({ apiClientProps: { serverId }, query: { id } }),
            );
            cloudRecSongs = dedupeSongsCrossPlatform(songs, exclusions);
            if (cloudRecSongs.length >= limit) return cloudRecSongs.slice(0, limit);
        } catch {
            // Fall through to remote/query rerank when backend RPC is unavailable.
        }
    }

    const backfillExclude =
        cloudRecSongs.length > 0
            ? [...(params.excludeTrackIds ?? []), ...cloudRecSongs.map((s) => s.id)]
            : params.excludeTrackIds;

    const remoteSongs = await recommendViaRemoteAndRerank({
        ...params,
        artistCooldown: overrides?.artistCooldown,
        excludeKeys,
        excludeTrackIds: backfillExclude,
        limit: Math.max(1, limit - cloudRecSongs.length),
        maxPerAlbum: overrides?.maxPerAlbum,
        mmrLambda: overrides?.mmrLambda,
    });

    const combined = cloudRecSongs.length === 0 ? remoteSongs : [...cloudRecSongs, ...remoteSongs];
    return dedupeSongsCrossPlatform(combined, exclusions).slice(0, limit);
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

function orderedItems<T>(ids: string[], byId: Map<string, T>): T[] {
    const ordered: T[] = [];
    for (const id of ids) {
        const item = byId.get(id);
        if (item) ordered.push(item);
    }
    return ordered;
}

function orderedLocalItems<Raw extends { id: string }, T>(
    ids: string[],
    raw: Raw[],
    normalize: (item: Raw) => T,
): T[] {
    const byId = new Map(raw.map((item) => [item.id, normalize(item)]));
    const ordered = orderedItems(ids, byId);
    return ordered.length ? ordered : [...byId.values()];
}

function recommendationBridge(serverType: ServerType) {
    if (
        serverType === ServerType.LOCAL ||
        (CLOUD_SERVER_TYPES.has(serverType) && isLocalRecommendationEnabled())
    ) {
        return getDesktopBridge()?.hostBridge?.recommendation;
    }
    return undefined;
}

function recommendationRequest(params: RecommendationParams, seedSongs?: Song[]): RecommendRequest {
    const ids = new Set(params.seedTrackIds?.filter(Boolean));
    if (params.seedSong?.id) ids.add(params.seedSong.id);
    for (const song of seedSongs ?? []) if (song.id) ids.add(song.id);
    return {
        excludeTrackIds: params.excludeTrackIds,
        genreFilter: params.genreFilter,
        languageFilter: params.languageFilter,
        libraryId: params.serverId,
        limit: params.limit,
        onlySimilar: params.onlySimilar,
        overrides: params.overrides,
        profile: params.profile,
        seedTrackIds: ids.size ? [...ids] : undefined,
    };
}

async function resolveCloudItems<T extends Album | Song>(
    ids: string[],
    raw: unknown[],
    kind: T['_itemType'],
    cached: () => Map<string, T>,
    getDetail: (id: string) => Promise<T>,
): Promise<T[]> {
    if (!ids.length) return [];
    const byId = cached();
    for (const candidate of raw ?? []) {
        const item = candidate as T | undefined;
        if (item?._itemType === kind && item.id) byId.set(item.id, item);
    }
    const missing = ids.filter((id) => !byId.has(id)).slice(0, MAX_REMOTE_DETAIL_LOOKUPS);
    if (missing.length) {
        const settled = await Promise.allSettled(missing.map(getDetail));
        for (const entry of settled) {
            if (entry.status === 'fulfilled' && entry.value?.id) {
                byId.set(entry.value.id, entry.value);
            }
        }
    }
    return orderedItems(ids, byId);
}
