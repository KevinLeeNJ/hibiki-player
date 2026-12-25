// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    albumCount: vi.fn(),
    folder: vi.fn(),
    genreCount: vi.fn(),
    getQueryData: vi.fn(),
    prefetchQuery: vi.fn().mockResolvedValue(undefined),
    preloadItemImages: vi.fn(),
    songCount: vi.fn(),
}));

vi.mock('/@/renderer/lib/react-query', () => ({
    queryClient: {
        getQueryData: mocks.getQueryData,
        prefetchQuery: mocks.prefetchQuery,
    },
}));

vi.mock('/@/renderer/store', () => ({
    useAuthStore: { getState: () => ({ currentServer: { id: 'srv-1' } }) },
    useSettingsStore: {
        getState: () => ({
            lists: {
                album: { display: 'grid', itemsPerPage: 100, pagination: 'infinite' },
                albumArtist: { display: 'grid', itemsPerPage: 100, pagination: 'infinite' },
                artist: { display: 'grid', itemsPerPage: 100, pagination: 'infinite' },
                genre: { display: 'grid', itemsPerPage: 100, pagination: 'infinite' },
                song: { display: 'table', itemsPerPage: 100, pagination: 'infinite' },
            },
        }),
    },
}));

vi.mock('/@/renderer/features/albums/api/album-api', () => ({
    albumQueries: {
        listCount: mocks.albumCount.mockImplementation((args) => ({
            queryKey: ['srv-1', 'albums', 'count', args.query],
        })),
    },
}));

vi.mock('/@/renderer/features/songs/api/songs-api', () => ({
    songsQueries: {
        listCount: mocks.songCount.mockImplementation((args) => ({
            queryKey: ['srv-1', 'songs', 'count', args.query],
        })),
    },
}));

vi.mock('/@/renderer/features/genres/api/genres-api', () => ({
    genresQueries: {
        listCount: mocks.genreCount.mockImplementation((args) => ({
            queryKey: ['srv-1', 'genres', 'count', args.query],
        })),
    },
}));

vi.mock('/@/renderer/features/folders/api/folder-api', () => ({
    folderQueries: {
        folder: mocks.folder.mockImplementation((args) => ({
            queryKey: ['srv-1', 'folders', args.query],
        })),
    },
}));

vi.mock('/@/renderer/utils/cover-preloader', () => ({
    preloadItemImages: mocks.preloadItemImages,
}));

vi.mock('/@/renderer/features/albums/routes/album-list-route', () => ({ default: () => null }));
vi.mock('/@/renderer/features/shared/components/library-list', () => ({ default: () => null }));
vi.mock('/@/renderer/features/favorites/routes/favorites-route', () => ({ default: () => null }));
vi.mock('/@/renderer/features/songs/routes/song-list-route', () => ({ default: () => null }));

vi.mock('/@/renderer/features/playlists/routes/playlist-detail-song-list-route', () => ({
    default: () => null,
}));

import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';
import {
    loadAlbumListRoute,
    preloadPlaylist,
    preloadRoute,
} from '/@/renderer/router/route-preload';
import { AppRoute } from '/@/renderer/router/routes';

beforeEach(() => {
    vi.clearAllMocks();
});

describe('route-preload', () => {
    it('warms the same server-scoped query used by the playlist route', () => {
        preloadPlaylist('', 'p1');
        preloadPlaylist('srv-1', '');
        expect(mocks.prefetchQuery).not.toHaveBeenCalled();
        preloadPlaylist('srv-1', 'p1');
        const { queryKey } = playlistsQueries.detail({ query: { id: 'p1' }, serverId: 'srv-1' });
        expect(mocks.prefetchQuery).toHaveBeenCalledWith(expect.objectContaining({ queryKey }));
    });

    it('deduplicates route module imports across repeated calls', async () => {
        const first = loadAlbumListRoute();
        const second = loadAlbumListRoute();
        expect(first).toBe(second);
        await expect(first).resolves.toBeDefined();
    });

    it('prefetches album count and inner view when preloading albums route', () => {
        preloadRoute(AppRoute.LIBRARY_ALBUMS);

        expect(mocks.albumCount).toHaveBeenCalledWith({
            query: { limit: 100, sortBy: 'name', sortOrder: 'ASC' },
            serverId: 'srv-1',
        });
        expect(mocks.prefetchQuery).toHaveBeenCalledTimes(1);
    });

    it('preloads the favorite first page and its table covers without affecting regular songs', async () => {
        const items = [{ id: 'song' }];
        mocks.getQueryData.mockReturnValueOnce({ items });
        preloadRoute(AppRoute.FAVORITES);
        await Promise.resolve();
        expect(mocks.getQueryData).toHaveBeenCalledWith([
            'srv-1',
            'songs',
            'list',
            { favorite: true, sortBy: 'name', sortOrder: 'ASC' },
            { limit: 100, startIndex: 0 },
        ]);
        expect(mocks.preloadItemImages).toHaveBeenCalledWith(items, 'song', 'table', 14);
        preloadRoute(AppRoute.LIBRARY_SONGS);
        expect(mocks.songCount).toHaveBeenLastCalledWith({
            query: { limit: 100, sortBy: 'name', sortOrder: 'ASC' },
            serverId: 'srv-1',
        });
    });
});
