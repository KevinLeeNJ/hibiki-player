import i18n from '/@/i18n/i18n';
import { JellyfinController } from '/@/renderer/api/jellyfin/jellyfin-controller';
import { LocalController } from '/@/renderer/api/local/local-controller';
import { NavidromeController } from '/@/renderer/api/navidrome/navidrome-controller';
import { SubsonicController } from '/@/renderer/api/subsonic/subsonic-controller';
import { mergeMusicFolderId } from '/@/renderer/api/utils-music-folder';
import {
    ensureServerWatermarkSynced,
    invalidateServerCacheCategories,
    reconcileServerEntities,
    registerServerCacheProbe,
    withServerEntityCache,
} from '/@/renderer/features/cache/server-cache-service';
import { allowTransientServerOrigin } from '/@/renderer/platform/tauri-http-proxy';
import { getServerById, useAuthStore, useSettingsStore } from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { toast } from '/@/shared/components/toast/toast';
import {
    Album,
    ControllerEndpoint,
    InternalControllerEndpoint,
    LibraryItem,
    ServerListItemWithCredential,
    ServerType,
    Song,
} from '/@/shared/types/domain-types';

type ApiController = Record<ServerType, InternalControllerEndpoint>;

const endpoints: ApiController = {
    jellyfin: JellyfinController,
    local: LocalController,
    navidrome: NavidromeController,
    subsonic: SubsonicController,
};

const SENSITIVE_KEY_PATTERN = /password|token|credential|authorization|secret|cookie/i;
const MAX_ARRAY_ITEMS = 20;
const MAX_STRING_LENGTH = 200;

const sanitizeValue = (value: unknown, depth = 0): unknown => {
    if (value === null || value === undefined) {
        return value;
    }

    if (typeof value === 'string') {
        return value.length > MAX_STRING_LENGTH
            ? `${value.slice(0, MAX_STRING_LENGTH)}…(${value.length})`
            : value;
    }

    if (typeof value !== 'object') {
        return value;
    }

    if (depth >= 4) {
        return '[Truncated]';
    }

    if (Array.isArray(value)) {
        const items = value.slice(0, MAX_ARRAY_ITEMS).map((item) => sanitizeValue(item, depth + 1));
        if (value.length > MAX_ARRAY_ITEMS) {
            items.push(`…(+${value.length - MAX_ARRAY_ITEMS} more)`);
        }
        return items;
    }

    const result: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
        if (SENSITIVE_KEY_PATTERN.test(key)) {
            result[key] = '[Redacted]';
            continue;
        }
        result[key] = sanitizeValue(nested, depth + 1);
    }
    return result;
};

const OMITTED_CONTROLLER_ARG_KEYS = new Set([
    'apiClientProps',
    'body',
    'context',
    'query',
    'signal',
]);

const sanitizeControllerArgs = (endpoint: string, args: unknown[]): unknown => {
    if (endpoint === 'authenticate') {
        const [url] = args;
        return { url: typeof url === 'string' ? url : undefined };
    }

    const first = args[0];
    if (!first || typeof first !== 'object') {
        return args.length === 0 ? undefined : sanitizeValue(args);
    }

    const input = first as Record<string, unknown>;
    const sanitized: Record<string, unknown> = {};

    if (input.query !== undefined) {
        sanitized.query = sanitizeValue(input.query);
    }

    if (input.body !== undefined) {
        sanitized.body = sanitizeValue(input.body);
    }

    for (const [key, value] of Object.entries(input)) {
        if (OMITTED_CONTROLLER_ARG_KEYS.has(key)) {
            continue;
        }
        sanitized[key] = sanitizeValue(value);
    }

    return sanitized;
};

const OMITTED_CONTROLLER_LOG_ENDPOINTS = new Set<keyof ControllerEndpoint>([
    'getDownloadUrl',
    'getImageRequest',
    'getImageUrl',
    'getStreamUrl',
]);

const apiController = <K extends keyof ControllerEndpoint>(
    endpoint: K,
    type?: ServerType,
): NonNullable<InternalControllerEndpoint[K]> => {
    const serverType = type || useAuthStore.getState().currentServer?.type;

    if (!serverType) {
        toast.error({
            message: i18n.t('error.serverNotSelectedError') as string,
            title: i18n.t('error.apiRouteError') as string,
        });

        logger.error('No server selected', {
            serverType,
        });
        throw new Error(`No server selected`);
    }

    const controllerFn = endpoints?.[serverType]?.[endpoint];

    if (typeof controllerFn !== 'function') {
        logger.error(`Endpoint ${endpoint} is not implemented for ${serverType}`, {
            endpoint,
            serverType,
        });

        throw new Error(
            i18n.t('error.endpointNotImplementedError', {
                endpoint,
                serverType,
            }) as string,
        );
    }

    if (OMITTED_CONTROLLER_LOG_ENDPOINTS.has(endpoint)) {
        return controllerFn;
    }

    return ((...args: unknown[]) => {
        const started = performance.now();
        const serverId = (args[0] as undefined | { apiClientProps?: { serverId?: string } })
            ?.apiClientProps?.serverId;

        const logResult = (error?: unknown, value?: unknown) => {
            logger.debug(`Controller ${String(endpoint)}${error != null ? ' failed' : ''}`, {
                args: sanitizeControllerArgs(String(endpoint), args),
                durationMs: Math.round(performance.now() - started),
                serverId,
                serverType,
                ...(error != null
                    ? { error: error instanceof Error ? error.message : String(error) }
                    : { result: sanitizeValue(value) }),
            });
        };

        try {
            const result = (controllerFn as (...a: unknown[]) => unknown)(...args);
            if (result instanceof Promise) {
                return result.then(
                    (value) => {
                        logResult(undefined, value);
                        return value;
                    },
                    (error) => {
                        logResult(error);
                        throw error;
                    },
                );
            }
            logResult(undefined, result);
            return result;
        } catch (error) {
            logResult(error);
            throw error;
        }
    }) as NonNullable<InternalControllerEndpoint[K]>;
};

type Args<K extends Endpoint> = Parameters<Required<ControllerEndpoint>[K]>[0];
type Endpoint = Exclude<keyof ControllerEndpoint, 'authenticate'>;
type Result<K extends Endpoint> = ReturnType<Required<InternalControllerEndpoint>[K]>;

const requireServer = (endpoint: Endpoint, serverId: string) => {
    const server = getServerById(serverId);
    if (!server) {
        throw new Error(`${i18n.t('error.apiRouteError')}: ${endpoint}`);
    }
    return server;
};

const withServer = <T extends { apiClientProps: { serverId: string }; context?: object }>(
    args: T,
    server: ServerListItemWithCredential,
) => {
    const { pathReplace, pathReplaceWith } = useSettingsStore.getState().general;
    return {
        ...args,
        apiClientProps: { ...args.apiClientProps, server },
        context: { ...args.context, pathReplace, pathReplaceWith },
    };
};

const dispatch = <K extends Endpoint>(
    endpoint: K,
    args: Args<K>,
    server: ServerListItemWithCredential,
): Result<K> => {
    // TypeScript loses the correlation between an indexed function and its argument union.
    const input = withServer(args, server);
    const run = apiController(endpoint, server.type) as unknown as (
        request: typeof input,
    ) => Result<K>;
    return run(input);
};

const route =
    <K extends Endpoint>(endpoint: K) =>
    (args: Args<K>) =>
        dispatch(endpoint, args, requireServer(endpoint, args.apiClientProps.serverId));

type FolderEndpoint = {
    [K in Endpoint]: Args<K> extends { query: { musicFolderId?: string | string[] } } ? K : never;
}[Endpoint];

const folderRoute =
    <K extends FolderEndpoint>(endpoint: K) =>
    (args: Args<K>) => {
        const server = requireServer(endpoint, args.apiClientProps.serverId);
        const query = mergeMusicFolderId(args.query, server);
        return dispatch(endpoint, { ...args, query }, server);
    };

const detailMutation =
    <K extends 'createFavorite' | 'deleteFavorite' | 'setRating'>(endpoint: K) =>
    (args: Args<K>) => {
        const server = requireServer(endpoint, args.apiClientProps.serverId);
        const exec = async (): Promise<Awaited<Result<K>>> => {
            const result = await dispatch(endpoint, args, server);
            if (server.type !== ServerType.LOCAL) {
                void invalidateServerCacheCategories(server.id, [
                    'album_detail',
                    'artist_detail',
                    'song_detail',
                ]);
            }
            return result;
        };
        return exec();
    };

export const controller = {
    addToPlaylist: route('addToPlaylist'),
    authenticate(url, body, type) {
        if (type !== ServerType.LOCAL) {
            allowTransientServerOrigin(url);
        }
        return apiController('authenticate', type)(url, body);
    },
    createFavorite: detailMutation('createFavorite'),
    createPlaylist: route('createPlaylist'),
    deleteArtistImage(args) {
        const server = requireServer('deleteArtistImage', args.apiClientProps.serverId);
        const promise = dispatch('deleteArtistImage', args, server);
        if (promise && server.type !== ServerType.LOCAL) {
            return promise.then((res) => {
                void invalidateServerCacheCategories(server.id, ['artist_detail', 'artist_info']);
                return res;
            });
        }
        return promise;
    },
    deleteFavorite: detailMutation('deleteFavorite'),
    deletePlaylist: route('deletePlaylist'),
    deletePlaylistImage: route('deletePlaylistImage'),
    getAlbumArtistDetail(args) {
        const server = requireServer('getAlbumArtistDetail', args.apiClientProps.serverId);
        const run = () => dispatch('getAlbumArtistDetail', args, server);
        if (server.type === ServerType.LOCAL) {
            return run();
        }
        return withServerEntityCache(
            server.id,
            'artist_detail',
            `artist_detail:${args.query.id}`,
            args.query.id,
            async () => {
                const fresh = await run();
                if (fresh?.id) {
                    reconcileServerEntities(server.id, [
                        {
                            entityId: String(fresh.id),
                            entityType: 'artist',
                            imageId: fresh.imageId ?? '',
                            name: fresh.name ?? '',
                        },
                    ]);
                }
                return fresh;
            },
        );
    },
    getAlbumArtistInfo(args) {
        const server = getServerById(args.apiClientProps.serverId);

        if (!server) {
            return Promise.resolve(null);
        }

        const fn = apiController('getAlbumArtistInfo', server.type);
        const run = () => fn(withServer(args, server));
        if (server.type === ServerType.LOCAL) {
            return run();
        }
        const id = args.query.id ?? '';
        return withServerEntityCache(
            server.id,
            'artist_info',
            `artist_info:${id}`,
            id || null,
            run,
        );
    },
    getAlbumArtistList: folderRoute('getAlbumArtistList'),
    getAlbumArtistListCount: folderRoute('getAlbumArtistListCount'),
    getAlbumDetail(args) {
        const server = requireServer('getAlbumDetail', args.apiClientProps.serverId);
        const run = () => dispatch('getAlbumDetail', args, server);
        if (server.type === ServerType.LOCAL) {
            return run();
        }
        return withServerEntityCache(
            server.id,
            'album_detail',
            `album_detail:${args.query.id}`,
            args.query.id,
            async () => {
                const fresh = await run();
                if (fresh?.id) {
                    const refs = [
                        {
                            artist: fresh.albumArtistName || fresh.albumArtists?.[0]?.name || '',
                            entityId: String(fresh.id),
                            entityType: 'album' as const,
                            imageId: fresh.imageId ?? '',
                            name: fresh.name ?? '',
                        },
                        ...(fresh.songs ?? []).map((s) => ({
                            album: s.album ?? fresh.name ?? '',
                            artist: s.artistName || s.artists?.[0]?.name || '',
                            entityId: String(s.id),
                            entityType: 'song' as const,
                            imageId: s.imageId ?? '',
                            name: s.name ?? '',
                        })),
                    ];
                    reconcileServerEntities(server.id, refs);
                }
                return fresh;
            },
        );
    },
    async getAlbumList(args) {
        const server = requireServer('getAlbumList', args.apiClientProps.serverId);
        if (server.type !== ServerType.LOCAL && args.query?.genreIds?.length) {
            const albums = await resolveCloudGenreAlbums(
                server.id,
                args.query.genreIds,
                args.query.searchTerm,
            );
            const start = args.query.startIndex ?? 0;
            const limit = args.query.limit ?? albums.length;
            return {
                items: albums.slice(start, start + limit),
                startIndex: start,
                totalRecordCount: albums.length,
            };
        }
        return folderRoute('getAlbumList')(args);
    },
    async getAlbumListCount(args) {
        const server = requireServer('getAlbumListCount', args.apiClientProps.serverId);
        if (server.type !== ServerType.LOCAL && args.query?.genreIds?.length) {
            const albums = await resolveCloudGenreAlbums(
                server.id,
                args.query.genreIds,
                args.query.searchTerm,
            );
            return albums.length;
        }
        return folderRoute('getAlbumListCount')(args);
    },
    getAlbumRadio: route('getAlbumRadio'),
    getArtistList: folderRoute('getArtistList'),
    getArtistRadio: route('getArtistRadio'),
    getDownloadUrl: route('getDownloadUrl'),
    getFavoriteSongs: route('getFavoriteSongs'),
    getFolder: folderRoute('getFolder'),
    async getGenreList(args) {
        const server = requireServer('getGenreList', args.apiClientProps.serverId);
        // 100% classification-driven genres for both local and remote libraries.
        if (server.type !== ServerType.LOCAL) {
            const { getRecommendationGenres } =
                await import('/@/renderer/features/recommendation/recommendation-client');
            const items = await getRecommendationGenres(server.id, server.type);
            const search = args.query?.searchTerm?.trim().toLowerCase();
            const filtered = search
                ? items.filter(
                      (g) =>
                          g.id.toLowerCase().includes(search) ||
                          g.name.toLowerCase().includes(search),
                  )
                : items;
            return {
                items: filtered,
                startIndex: 0,
                totalRecordCount: filtered.length,
            };
        }
        const mergedQuery = mergeMusicFolderId(args.query, server);
        return dispatch('getGenreList', { ...args, query: mergedQuery }, server);
    },
    getImageRequest(args) {
        const server = getServerById(args.apiClientProps.serverId);

        return server ? dispatch('getImageRequest', args, server) || null : null;
    },
    getImageUrl(args) {
        const server = getServerById(args.apiClientProps.serverId);

        return server ? dispatch('getImageUrl', args, server) || null : null;
    },
    getLyrics: route('getLyrics'),
    getMusicFolderList(args) {
        const server = requireServer('getMusicFolderList', args.apiClientProps.serverId);
        const run = () => dispatch('getMusicFolderList', args, server);
        if (server.type === ServerType.LOCAL) {
            return run();
        }
        return withServerEntityCache(server.id, 'music_folders', 'music_folders', null, run);
    },
    getPlaylistDetail: route('getPlaylistDetail'),
    getPlaylistList: route('getPlaylistList'),
    getPlaylistListCount: route('getPlaylistListCount'),
    getPlaylistSongIds: route('getPlaylistSongIds'),
    getPlaylistSongList: route('getPlaylistSongList'),
    getPlayQueue: route('getPlayQueue'),
    getRandomSongList: folderRoute('getRandomSongList'),
    getRoles: route('getRoles'),
    getScanStatus: route('getScanStatus'),
    getServerInfo: route('getServerInfo'),
    getSimilarSongs: folderRoute('getSimilarSongs'),
    getSongDetail(args) {
        const server = requireServer('getSongDetail', args.apiClientProps.serverId);
        const run = () => dispatch('getSongDetail', args, server);
        if (server.type === ServerType.LOCAL) {
            return run();
        }
        return withServerEntityCache(
            server.id,
            'song_detail',
            `song_detail:${args.query.id}`,
            args.query.id,
            async () => {
                const fresh = await run();
                if (fresh?.id) {
                    reconcileServerEntities(server.id, [
                        {
                            album: fresh.album ?? '',
                            artist: fresh.artistName || fresh.artists?.[0]?.name || '',
                            entityId: String(fresh.id),
                            entityType: 'song',
                            imageId: fresh.imageId ?? '',
                            name: fresh.name ?? '',
                        },
                    ]);
                }
                return fresh;
            },
        );
    },
    async getSongList(args) {
        const server = requireServer('getSongList', args.apiClientProps.serverId);
        if (server.type !== ServerType.LOCAL && args.query?.genreIds?.length) {
            const songs = await resolveCloudGenreSongs(
                server.id,
                args.query.genreIds,
                args.query.searchTerm,
            );
            const start = args.query.startIndex ?? 0;
            const limit = args.query.limit ?? songs.length;
            return {
                items: songs.slice(start, start + limit),
                startIndex: start,
                totalRecordCount: songs.length,
            };
        }
        return folderRoute('getSongList')(args);
    },
    async getSongListCount(args) {
        const server = requireServer('getSongListCount', args.apiClientProps.serverId);
        if (server.type !== ServerType.LOCAL && args.query?.genreIds?.length) {
            const songs = await resolveCloudGenreSongs(
                server.id,
                args.query.genreIds,
                args.query.searchTerm,
            );
            return songs.length;
        }
        return folderRoute('getSongListCount')(args);
    },
    getStreamUrl: route('getStreamUrl'),
    getStructuredLyrics: route('getStructuredLyrics'),
    getTagList: route('getTagList'),
    getTopSongs: route('getTopSongs'),
    getUserInfo: route('getUserInfo'),
    getUserList: route('getUserList'),
    removeFromPlaylist: route('removeFromPlaylist'),
    savePlayQueue: route('savePlayQueue'),
    scrobble: route('scrobble'),
    search: folderRoute('search'),
    setPlaylistSongs: route('setPlaylistSongs'),
    setRating: detailMutation('setRating'),
    shareItem: route('shareItem'),
    startLibraryScan(args) {
        const server = requireServer('startLibraryScan', args.apiClientProps.serverId);
        const promise = dispatch('startLibraryScan', args, server);
        if (promise && server.type !== ServerType.LOCAL) {
            return promise.then((res) => {
                void ensureServerWatermarkSynced(server.id, true);
                return res;
            });
        }
        return promise;
    },
    updatePlaylist: route('updatePlaylist'),
    uploadArtistImage(args) {
        const server = requireServer('uploadArtistImage', args.apiClientProps.serverId);
        const promise = dispatch('uploadArtistImage', args, server);
        if (promise && server.type !== ServerType.LOCAL) {
            return promise.then((res) => {
                void invalidateServerCacheCategories(server.id, ['artist_detail', 'artist_info']);
                return res;
            });
        }
        return promise;
    },
    uploadPlaylistImage: route('uploadPlaylistImage'),
};

registerServerCacheProbe({
    getAlbumList: (args) => controller.getAlbumList(args as any) as Promise<any>,
    getScanStatus: (args) => controller.getScanStatus(args as any) as Promise<any>,
});

const CLOUD_SONGS_CACHE_TTL_MS = 60_000;
const cloudSongsCache = new Map<string, { fetchedAt: number; songs: Song[] }>();

async function resolveCloudGenreAlbums(
    serverId: string,
    genreIds: string[],
    searchTerm?: string,
): Promise<Album[]> {
    const songs = await resolveCloudGenreSongs(serverId, genreIds);
    const byAlbum = new Map<string, Album>();
    for (const s of songs) {
        if (!s.albumId) continue;
        const existing = byAlbum.get(s.albumId);
        if (existing) {
            existing.songCount = (existing.songCount ?? 0) + 1;
            existing.duration = (existing.duration ?? 0) + (s.duration ?? 0);
            continue;
        }
        byAlbum.set(s.albumId, {
            _itemType: LibraryItem.ALBUM,
            _serverId: s._serverId,
            _serverType: s._serverType,
            albumArtistName: s.albumArtists?.[0]?.name ?? s.artistName,
            albumArtists: s.albumArtists ?? s.artists ?? [],
            artists: s.artists ?? [],
            blurHash: null,
            comment: null,
            createdAt: s.createdAt ?? '',
            discs: null,
            dominantColor: null,
            duration: s.duration ?? 0,
            explicitStatus: s.explicitStatus ?? null,
            gain: null,
            genres: s.genres ?? [],
            id: s.albumId,
            imageId: s.imageId ?? null,
            imageUrl: s.imageUrl ?? null,
            isCompilation: null,
            lastPlayedAt: null,
            mbzId: null,
            mbzReleaseGroupId: null,
            missing: null,
            name: s.album ?? '',
            originalDate: null,
            originalYear: null,
            participants: null,
            peak: null,
            playCount: null,
            ratedAt: null,
            recordLabels: [],
            releaseDate: s.releaseDate ?? null,
            releaseType: null,
            releaseTypes: [],
            releaseYear: s.releaseYear ?? null,
            size: null,
            songCount: 1,
            sortName: s.album ?? '',
            starredAt: null,
            tags: null,
            thumbHash: null,
            trackYearRange: null,
            updatedAt: s.updatedAt ?? '',
            userFavorite: false,
            userRating: null,
            version: null,
        });
    }
    const albums = Array.from(byAlbum.values());
    const q = searchTerm?.trim().toLowerCase();
    return q
        ? albums.filter(
              (a) =>
                  a.name.toLowerCase().includes(q) || a.albumArtistName.toLowerCase().includes(q),
          )
        : albums;
}

async function resolveCloudGenreSongs(
    serverId: string,
    genreIds: string[],
    searchTerm?: string,
): Promise<Song[]> {
    const { getTrackIdsForGenres, refreshLibraryClassifications } =
        await import('/@/renderer/features/recommendation/classification-store');
    let matchingIds = getTrackIdsForGenres(serverId, genreIds);
    if (matchingIds.size === 0) {
        await refreshLibraryClassifications(serverId);
        matchingIds = getTrackIdsForGenres(serverId, genreIds);
    }
    if (matchingIds.size === 0) return [];

    const now = Date.now();
    const cached = cloudSongsCache.get(serverId);
    let allSongs: Song[];
    if (cached && now - cached.fetchedAt < CLOUD_SONGS_CACHE_TTL_MS) {
        allSongs = cached.songs;
    } else {
        const { fetchCloudLibrarySongs } =
            await import('/@/renderer/features/recommendation/remote-clap-analyzer');
        allSongs = await fetchCloudLibrarySongs(serverId);
        cloudSongsCache.set(serverId, { fetchedAt: now, songs: allSongs });
    }

    const q = searchTerm?.trim().toLowerCase();
    return allSongs.filter((song) => {
        if (!matchingIds.has(song.id)) return false;
        if (!q) return true;
        return (
            song.name.toLowerCase().includes(q) ||
            song.artistName.toLowerCase().includes(q) ||
            (song.album ?? '').toLowerCase().includes(q)
        );
    });
}
