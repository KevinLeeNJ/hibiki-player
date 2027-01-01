import { api } from '/@/renderer/api';
import { queryKeys } from '/@/renderer/api/query-keys';
import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { folderQueries } from '/@/renderer/features/folders/api/folder-api';
import { genresQueries } from '/@/renderer/features/genres/api/genres-api';
import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';
import { FILTER_KEYS } from '/@/renderer/features/shared/filter-keys';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { queryClient } from '/@/renderer/lib/react-query';
import { AppRoute } from '/@/renderer/router/routes';
import { useAuthStore, useSettingsStore } from '/@/renderer/store';
import { preloadItemImages } from '/@/renderer/utils/cover-preloader';
import {
    AlbumArtistListSort,
    AlbumListSort,
    ArtistListSort,
    GenreListSort,
    LibraryItem,
    PlaylistListSort,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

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

export const loadPlaylistDetail = createLazyLoader(
    () => import('/@/renderer/features/playlists/routes/playlist-detail-song-list-route'),
);

export function preloadPlaylist(serverId: string, id: string) {
    if (!serverId || !id) return;
    void loadPlaylistDetail().catch(() => undefined);
    void queryClient.prefetchQuery(playlistsQueries.detail({ query: { id }, serverId }));
}

const loadLibraryList = createLazyLoader(
    () => import('/@/renderer/features/shared/components/library-list'),
);

const ROUTE_LOADERS: Record<string, () => Promise<unknown>> = {
    [AppRoute.FAVORITES]: loadFavoritesRoute,
    [AppRoute.HOME]: loadHomeRoute,
    [AppRoute.LIBRARY_ALBUM_ARTISTS]: loadAlbumArtistListRoute,
    [AppRoute.LIBRARY_ALBUMS]: loadAlbumListRoute,
    [AppRoute.LIBRARY_ARTISTS]: loadArtistListRoute,
    [AppRoute.LIBRARY_FOLDERS]: loadFolderListRoute,
    [AppRoute.LIBRARY_GENRES]: loadGenreListRoute,
    [AppRoute.LIBRARY_SONGS]: loadSongListRoute,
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
    if (!serverId) return;
    if (routePath === AppRoute.HOME) return preloadHome(serverId);
    if (routePath === AppRoute.LIBRARY_FOLDERS) return preloadFolders(serverId);
    const listKey = ROUTE_TO_LIST_KEY[routePath];
    if (listKey) preloadList(serverId, listKey, routePath === AppRoute.FAVORITES);
}

export function preloadRouteChunks(routePath: string): void {
    const loader = ROUTE_LOADERS[routePath];
    if (loader) {
        void loader();
    }

    if (ROUTE_TO_LIST_KEY[routePath]) void loadLibraryList();
}

function getItemsPerPage(listKey: ItemListKey): number {
    return useSettingsStore.getState().lists[listKey]?.itemsPerPage ?? 100;
}

function preloadFolders(serverId: string) {
    const persisted = readPersistedListFilters(serverId, ItemListKey.FOLDER);
    const sortBy = (persisted[FILTER_KEYS.SHARED.SORT_BY] as SongListSort) ?? SongListSort.ID;
    const sortOrder = (persisted[FILTER_KEYS.SHARED.SORT_ORDER] as SortOrder) ?? SortOrder.ASC;
    void queryClient.prefetchQuery({
        ...folderQueries.folder({ query: { id: '0', sortBy, sortOrder }, serverId }),
        staleTime: 1000 * 60 * 5,
    });
}

function preloadHome(serverId: string) {
    const query = { limit: 18, sortBy: PlaylistListSort.UPDATED_AT, sortOrder: SortOrder.DESC };
    void queryClient.prefetchQuery({
        gcTime: 1000 * 60 * 30,
        queryFn: ({ signal }) =>
            api.controller.getPlaylistList({
                apiClientProps: { serverId, signal },
                query: { ...query, startIndex: 0 },
            }),
        queryKey: queryKeys.playlists.list(serverId, query),
        staleTime: 1000 * 60 * 5,
    });
}

function preloadList(serverId: string, listKey: ItemListKey, favorite: boolean) {
    const filters = readPersistedListFilters(serverId, listKey);
    const sorted = <T extends string>(fallback: T, defaultOrder?: SortOrder) => ({
        limit: getItemsPerPage(listKey),
        sortBy: (filters[FILTER_KEYS.SHARED.SORT_BY] ?? fallback) as T,
        sortOrder: (filters[FILTER_KEYS.SHARED.SORT_ORDER] ?? defaultOrder) as SortOrder,
    });
    const page = (query: object) => ({ ...query, startIndex: 0 });
    switch (listKey) {
        case ItemListKey.ALBUM: {
            const query = sorted(AlbumListSort.NAME, SortOrder.ASC);
            void preloadPage(
                albumQueries.listCount({ query, serverId }),
                queryKeys.albums.list(serverId, page(query)),
                LibraryItem.ALBUM,
            );
            break;
        }
        case ItemListKey.ALBUM_ARTIST: {
            const query = sorted(AlbumArtistListSort.NAME);
            void preloadPage(
                artistsQueries.albumArtistListCount({ query, serverId }),
                queryKeys.albumArtists.list(serverId, page(query)),
                LibraryItem.ALBUM_ARTIST,
            );
            break;
        }
        case ItemListKey.ARTIST: {
            const role = filters[FILTER_KEYS.ARTIST.ROLE] ?? undefined;
            const query = { ...sorted(ArtistListSort.NAME), role };
            void preloadPage(
                artistsQueries.artistListCount({ query, serverId }),
                queryKeys.artists.list(serverId, page(query)),
                LibraryItem.ARTIST,
            );
            break;
        }
        case ItemListKey.GENRE: {
            const query = sorted(GenreListSort.NAME);
            void queryClient.prefetchQuery(genresQueries.listCount({ query, serverId }));
            break;
        }
        case ItemListKey.SONG: {
            const sort = sorted(SongListSort.NAME, SortOrder.ASC);
            const query = favorite ? { ...sort, favorite: true } : sort;
            void preloadPage(
                songsQueries.listCount({ query, serverId }),
                queryKeys.songs.list(serverId, page(query)),
                LibraryItem.SONG,
            );
            break;
        }
    }
}

async function preloadPage(
    count: ReturnType<typeof albumQueries.listCount>,
    pageKey: readonly unknown[],
    itemType: LibraryItem,
) {
    await queryClient.prefetchQuery(count);
    const cached = queryClient.getQueryData<{ items: Parameters<typeof preloadItemImages>[0] }>(
        pageKey,
    );
    if (!cached?.items) return;
    const isArtist = itemType === LibraryItem.ALBUM_ARTIST || itemType === LibraryItem.ARTIST;
    preloadItemImages(
        cached.items,
        itemType,
        itemType === LibraryItem.SONG ? 'table' : 'itemCard',
        isArtist ? 12 : 14,
    );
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
