import { api } from '/@/renderer/api';
import { queryKeys } from '/@/renderer/api/query-keys';
import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { folderQueries } from '/@/renderer/features/folders/api/folder-api';
import { genresQueries } from '/@/renderer/features/genres/api/genres-api';
import { radioQueries } from '/@/renderer/features/radio/api/radio-api';
import { FILTER_KEYS } from '/@/renderer/features/shared/utils';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { queryClient } from '/@/renderer/lib/react-query';
import { AppRoute } from '/@/renderer/router/routes';
import { useAuthStore, useSettingsStore } from '/@/renderer/store';
import { preloadItemImages } from '/@/renderer/utils/cover-preloader';
import {
    Album,
    AlbumArtist,
    AlbumArtistListSort,
    AlbumListSort,
    Artist,
    ArtistListSort,
    GenreListSort,
    LibraryItem,
    Song,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';
import { ItemListKey, ListDisplayType, ListPaginationType } from '/@/shared/types/types';

function createLazyLoader<T>(loader: () => Promise<T>): () => Promise<T> {
    let cached: null | Promise<T> = null;
    return () => {
        if (!cached) {
            cached = loader().catch((error) => {
                cached = null;
                throw error;
            });
        }
        return cached;
    };
}

export const loadHomeRoute = createLazyLoader(
    () => import('/@/renderer/features/home/routes/home-route'),
);
export const loadFavoritesRoute = createLazyLoader(
    () => import('/@/renderer/features/favorites/routes/favorites-route'),
);
export const loadAlbumListRoute = createLazyLoader(
    () => import('/@/renderer/features/albums/routes/album-list-route'),
);
export const loadSongListRoute = createLazyLoader(
    () => import('/@/renderer/features/songs/routes/song-list-route'),
);
export const loadAlbumArtistListRoute = createLazyLoader(
    () => import('/@/renderer/features/artists/routes/album-artist-list-route'),
);
export const loadArtistListRoute = createLazyLoader(
    () => import('/@/renderer/features/artists/routes/artist-list-route'),
);
export const loadGenreListRoute = createLazyLoader(
    () => import('/@/renderer/features/genres/routes/genre-list-route'),
);
export const loadFolderListRoute = createLazyLoader(
    () => import('/@/renderer/features/folders/routes/folder-list-route'),
);
export const loadRadioListRoute = createLazyLoader(
    () => import('/@/renderer/features/radio/routes/radio-list-route'),
);

const innerViewLoaders: Record<string, () => Promise<unknown>> = {
    'album:detail:infinite': createLazyLoader(
        () => import('/@/renderer/features/albums/components/album-list-infinite-detail'),
    ),
    'album:detail:paginated': createLazyLoader(
        () => import('/@/renderer/features/albums/components/album-list-paginated-detail'),
    ),
    'album:grid:infinite': createLazyLoader(
        () => import('/@/renderer/features/albums/components/album-list-infinite-grid'),
    ),
    'album:grid:paginated': createLazyLoader(
        () => import('/@/renderer/features/albums/components/album-list-paginated-grid'),
    ),
    'album:table:infinite': createLazyLoader(
        () => import('/@/renderer/features/albums/components/album-list-infinite-table'),
    ),
    'album:table:paginated': createLazyLoader(
        () => import('/@/renderer/features/albums/components/album-list-paginated-table'),
    ),
    'albumArtist:grid:infinite': createLazyLoader(
        () => import('/@/renderer/features/artists/components/album-artist-list-infinite-grid'),
    ),
    'albumArtist:grid:paginated': createLazyLoader(
        () => import('/@/renderer/features/artists/components/album-artist-list-paginated-grid'),
    ),
    'albumArtist:table:infinite': createLazyLoader(
        () => import('/@/renderer/features/artists/components/album-artist-list-infinite-table'),
    ),
    'albumArtist:table:paginated': createLazyLoader(
        () => import('/@/renderer/features/artists/components/album-artist-list-paginated-table'),
    ),
    'artist:grid:infinite': createLazyLoader(
        () => import('/@/renderer/features/artists/components/artist-list-infinite-grid'),
    ),
    'artist:grid:paginated': createLazyLoader(
        () => import('/@/renderer/features/artists/components/artist-list-paginated-grid'),
    ),
    'artist:table:infinite': createLazyLoader(
        () => import('/@/renderer/features/artists/components/artist-list-infinite-table'),
    ),
    'artist:table:paginated': createLazyLoader(
        () => import('/@/renderer/features/artists/components/artist-list-paginated-table'),
    ),
    'genre:grid:infinite': createLazyLoader(
        () => import('/@/renderer/features/genres/components/genre-list-infinite-grid'),
    ),
    'genre:grid:paginated': createLazyLoader(
        () => import('/@/renderer/features/genres/components/genre-list-paginated-grid'),
    ),
    'genre:table:infinite': createLazyLoader(
        () => import('/@/renderer/features/genres/components/genre-list-infinite-table'),
    ),
    'genre:table:paginated': createLazyLoader(
        () => import('/@/renderer/features/genres/components/genre-list-paginated-table'),
    ),
    'song:grid:infinite': createLazyLoader(
        () => import('/@/renderer/features/songs/components/song-list-infinite-grid'),
    ),
    'song:grid:paginated': createLazyLoader(
        () => import('/@/renderer/features/songs/components/song-list-paginated-grid'),
    ),
    'song:table:infinite': createLazyLoader(
        () => import('/@/renderer/features/songs/components/song-list-infinite-table'),
    ),
    'song:table:paginated': createLazyLoader(
        () => import('/@/renderer/features/songs/components/song-list-paginated-table'),
    ),
};

const ROUTE_LOADERS: Record<string, () => Promise<unknown>> = {
    [AppRoute.FAVORITES]: loadFavoritesRoute,
    [AppRoute.HOME]: loadHomeRoute,
    [AppRoute.LIBRARY_ALBUM_ARTISTS]: loadAlbumArtistListRoute,
    [AppRoute.LIBRARY_ALBUMS]: loadAlbumListRoute,
    [AppRoute.LIBRARY_ARTISTS]: loadArtistListRoute,
    [AppRoute.LIBRARY_FOLDERS]: loadFolderListRoute,
    [AppRoute.LIBRARY_GENRES]: loadGenreListRoute,
    [AppRoute.LIBRARY_SONGS]: loadSongListRoute,
    [AppRoute.RADIO]: loadRadioListRoute,
};

const ROUTE_TO_LIST_KEY: Partial<Record<string, ItemListKey>> = {
    [AppRoute.FAVORITES]: ItemListKey.SONG,
    [AppRoute.LIBRARY_ALBUM_ARTISTS]: ItemListKey.ALBUM_ARTIST,
    [AppRoute.LIBRARY_ALBUMS]: ItemListKey.ALBUM,
    [AppRoute.LIBRARY_ARTISTS]: ItemListKey.ARTIST,
    [AppRoute.LIBRARY_GENRES]: ItemListKey.GENRE,
    [AppRoute.LIBRARY_SONGS]: ItemListKey.SONG,
};

export function preloadRoute(routePath: string): void {
    preloadRouteChunks(routePath);

    const serverId = useAuthStore.getState().currentServer?.id;
    if (!serverId) {
        return;
    }

    switch (routePath) {
        case AppRoute.FAVORITES: {
            const persisted = readPersistedListFilters(serverId, ItemListKey.SONG);
            const itemsPerPage = getItemsPerPage(ItemListKey.SONG);
            const sortBy =
                (persisted[FILTER_KEYS.SHARED.SORT_BY] as SongListSort | undefined) ??
                SongListSort.NAME;
            const sortOrder =
                (persisted[FILTER_KEYS.SHARED.SORT_ORDER] as SortOrder | undefined) ??
                SortOrder.ASC;
            const query = { favorite: true, sortBy, sortOrder };
            void queryClient
                .prefetchQuery(
                    songsQueries.listCount({
                        query: { ...query, limit: itemsPerPage },
                        serverId,
                    }),
                )
                .then(() => {
                    const cached = queryClient.getQueryData<{ items: Song[] }>(
                        queryKeys.songs.list(serverId, {
                            ...query,
                            limit: itemsPerPage,
                            startIndex: 0,
                        }),
                    );
                    if (cached?.items) {
                        preloadItemImages(cached.items, LibraryItem.SONG, 'table', 14);
                    }
                });
            break;
        }
        case AppRoute.LIBRARY_ALBUM_ARTISTS: {
            const persisted = readPersistedListFilters(serverId, ItemListKey.ALBUM_ARTIST);
            const itemsPerPage = getItemsPerPage(ItemListKey.ALBUM_ARTIST);
            const sortBy =
                (persisted[FILTER_KEYS.SHARED.SORT_BY] as AlbumArtistListSort | undefined) ??
                AlbumArtistListSort.NAME;
            const sortOrder = persisted[FILTER_KEYS.SHARED.SORT_ORDER] as SortOrder;
            const query = { sortBy, sortOrder };
            void queryClient
                .prefetchQuery(
                    artistsQueries.albumArtistListCount({
                        query: { ...query, limit: itemsPerPage },
                        serverId,
                    }),
                )
                .then(() => {
                    const cached = queryClient.getQueryData<{ items: AlbumArtist[] }>(
                        queryKeys.albumArtists.list(serverId, {
                            ...query,
                            limit: itemsPerPage,
                            startIndex: 0,
                        }),
                    );
                    if (cached?.items) {
                        preloadItemImages(cached.items, LibraryItem.ALBUM_ARTIST, 'itemCard', 12);
                    }
                });
            break;
        }
        case AppRoute.LIBRARY_ALBUMS: {
            const persisted = readPersistedListFilters(serverId, ItemListKey.ALBUM);
            const itemsPerPage = getItemsPerPage(ItemListKey.ALBUM);
            const sortBy =
                (persisted[FILTER_KEYS.SHARED.SORT_BY] as AlbumListSort | undefined) ??
                AlbumListSort.NAME;
            const sortOrder =
                (persisted[FILTER_KEYS.SHARED.SORT_ORDER] as SortOrder | undefined) ??
                SortOrder.ASC;
            const query = { sortBy, sortOrder };
            void queryClient
                .prefetchQuery(
                    albumQueries.listCount({
                        query: { ...query, limit: itemsPerPage },
                        serverId,
                    }),
                )
                .then(() => {
                    const cached = queryClient.getQueryData<{ items: Album[] }>(
                        queryKeys.albums.list(serverId, {
                            ...query,
                            limit: itemsPerPage,
                            startIndex: 0,
                        }),
                    );
                    if (cached?.items) {
                        preloadItemImages(cached.items, LibraryItem.ALBUM, 'itemCard', 14);
                    }
                });
            break;
        }
        case AppRoute.LIBRARY_ARTISTS: {
            const persisted = readPersistedListFilters(serverId, ItemListKey.ARTIST);
            const itemsPerPage = getItemsPerPage(ItemListKey.ARTIST);
            const sortBy =
                (persisted[FILTER_KEYS.SHARED.SORT_BY] as ArtistListSort | undefined) ??
                ArtistListSort.NAME;
            const sortOrder = persisted[FILTER_KEYS.SHARED.SORT_ORDER] as SortOrder;
            const role = persisted[FILTER_KEYS.ARTIST.ROLE];
            const query = {
                role: role ?? undefined,
                sortBy,
                sortOrder,
            };
            void queryClient
                .prefetchQuery(
                    artistsQueries.artistListCount({
                        query: { ...query, limit: itemsPerPage },
                        serverId,
                    }),
                )
                .then(() => {
                    const cached = queryClient.getQueryData<{ items: Artist[] }>(
                        queryKeys.artists.list(serverId, {
                            ...query,
                            limit: itemsPerPage,
                            startIndex: 0,
                        }),
                    );
                    if (cached?.items) {
                        preloadItemImages(cached.items, LibraryItem.ARTIST, 'itemCard', 12);
                    }
                });
            break;
        }
        case AppRoute.LIBRARY_FOLDERS: {
            const persisted = readPersistedListFilters(serverId, ItemListKey.FOLDER);
            const sortBy =
                (persisted[FILTER_KEYS.SHARED.SORT_BY] as SongListSort | undefined) ??
                SongListSort.ID;
            const sortOrder =
                (persisted[FILTER_KEYS.SHARED.SORT_ORDER] as SortOrder | undefined) ??
                SortOrder.ASC;
            void queryClient.prefetchQuery({
                ...folderQueries.folder({
                    query: { id: '0', sortBy, sortOrder },
                    serverId,
                }),
                staleTime: 1000 * 60 * 5,
            });
            break;
        }
        case AppRoute.LIBRARY_GENRES: {
            const persisted = readPersistedListFilters(serverId, ItemListKey.GENRE);
            const itemsPerPage = getItemsPerPage(ItemListKey.GENRE);
            const sortBy =
                (persisted[FILTER_KEYS.SHARED.SORT_BY] as GenreListSort | undefined) ??
                GenreListSort.NAME;
            const sortOrder = persisted[FILTER_KEYS.SHARED.SORT_ORDER] as SortOrder;
            const query = { sortBy, sortOrder };
            void queryClient.prefetchQuery(
                genresQueries.listCount({
                    query: { ...query, limit: itemsPerPage },
                    serverId,
                }),
            );
            break;
        }
        case AppRoute.LIBRARY_SONGS: {
            const persisted = readPersistedListFilters(serverId, ItemListKey.SONG);
            const itemsPerPage = getItemsPerPage(ItemListKey.SONG);
            const sortBy =
                (persisted[FILTER_KEYS.SHARED.SORT_BY] as SongListSort | undefined) ??
                SongListSort.NAME;
            const sortOrder =
                (persisted[FILTER_KEYS.SHARED.SORT_ORDER] as SortOrder | undefined) ??
                SortOrder.ASC;
            const query = { sortBy, sortOrder };
            void queryClient
                .prefetchQuery(
                    songsQueries.listCount({
                        query: { ...query, limit: itemsPerPage },
                        serverId,
                    }),
                )
                .then(() => {
                    const cached = queryClient.getQueryData<{ items: Song[] }>(
                        queryKeys.songs.list(serverId, {
                            ...query,
                            limit: itemsPerPage,
                            startIndex: 0,
                        }),
                    );
                    if (cached?.items) {
                        preloadItemImages(cached.items, LibraryItem.SONG, 'table', 14);
                    }
                });
            break;
        }
        case AppRoute.RADIO: {
            void queryClient.prefetchQuery(
                radioQueries.list({
                    query: undefined,
                    serverId,
                }),
            );
            break;
        }
        default: {
            if (routePath === AppRoute.HOME) {
                void queryClient.prefetchQuery({
                    gcTime: 1000 * 60 * 30,
                    queryFn: ({ signal }) =>
                        api.controller.getPlaylistList({
                            apiClientProps: { serverId, signal },
                            query: {
                                limit: 18,
                                sortBy: 'updatedAt' as any,
                                sortOrder: SortOrder.DESC,
                                startIndex: 0,
                            },
                        }),
                    queryKey: queryKeys.playlists.list(serverId, {
                        limit: 18,
                        sortBy: 'updatedAt',
                        sortOrder: SortOrder.DESC,
                    }),
                    staleTime: 1000 * 60 * 5,
                });
            }
            break;
        }
    }
}

export function preloadRouteChunks(routePath: string): void {
    const loader = ROUTE_LOADERS[routePath];
    if (loader) {
        void loader();
    }

    const listKey = ROUTE_TO_LIST_KEY[routePath];
    if (listKey) {
        const listSettings = useSettingsStore.getState().lists[listKey];
        const display = listSettings?.display ?? ListDisplayType.GRID;
        const pagination = listSettings?.pagination ?? ListPaginationType.INFINITE;
        const innerLoader = innerViewLoaders[`${listKey}:${display}:${pagination}`];
        if (innerLoader) {
            void innerLoader();
        }
    }
}

function getItemsPerPage(listKey: ItemListKey): number {
    return useSettingsStore.getState().lists[listKey]?.itemsPerPage ?? 100;
}

function readPersistedListFilters(
    serverId: string,
    listKey: ItemListKey,
): Record<string, string | undefined> {
    if (typeof window === 'undefined' || !window.localStorage) {
        return {};
    }

    try {
        const raw = window.localStorage.getItem(`${serverId}-filters`);
        if (!raw) return {};
        const parsed = JSON.parse(raw) as Record<string, Record<string, string | undefined>>;
        return parsed?.[listKey] ?? {};
    } catch {
        return {};
    }
}

const PRIMARY_ROUTES = [
    AppRoute.HOME,
    AppRoute.FAVORITES,
    AppRoute.LIBRARY_ALBUMS,
    AppRoute.LIBRARY_SONGS,
    AppRoute.LIBRARY_ALBUM_ARTISTS,
    AppRoute.LIBRARY_ARTISTS,
    AppRoute.LIBRARY_GENRES,
    AppRoute.LIBRARY_FOLDERS,
    AppRoute.RADIO,
];

let idlePreloadScheduled = false;

export function preloadPrimaryRouteChunksOnIdle(): void {
    if (idlePreloadScheduled || typeof window === 'undefined') {
        return;
    }
    idlePreloadScheduled = true;

    let index = 0;
    const step = () => {
        if (index >= PRIMARY_ROUTES.length) {
            return;
        }
        const batch = PRIMARY_ROUTES.slice(index, index + 3);
        index += 3;
        for (const route of batch) {
            preloadRouteChunks(route);
        }
        if (index < PRIMARY_ROUTES.length) {
            scheduleNext();
        }
    };

    const scheduleNext = () => {
        if (typeof window.requestIdleCallback === 'function') {
            window.requestIdleCallback(step, { timeout: 1500 });
        } else {
            window.setTimeout(step, 120);
        }
    };

    scheduleNext();
}
