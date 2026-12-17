// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    albumCount: vi.fn(),
    albumList: vi.fn(),
    folder: vi.fn(),
    genreCount: vi.fn(),
    prefetchQuery: vi.fn().mockResolvedValue(undefined),
    preloadItemImages: vi.fn(),
    radioList: vi.fn(),
    songCount: vi.fn(),
}));

vi.mock('/@/renderer/lib/react-query', () => ({
    queryClient: {
        getQueryData: vi.fn(() => undefined),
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

vi.mock('/@/renderer/features/radio/api/radio-api', () => ({
    radioQueries: {
        list: mocks.radioList.mockImplementation(() => ({
            queryKey: ['srv-1', 'radio', 'list'],
        })),
    },
}));

vi.mock('/@/renderer/utils/cover-preloader', () => ({
    preloadItemImages: mocks.preloadItemImages,
}));

vi.mock('/@/renderer/features/albums/routes/album-list-route', () => ({ default: () => null }));
vi.mock('/@/renderer/features/albums/components/album-list-infinite-grid', () => ({
    AlbumListInfiniteGrid: () => null,
}));
vi.mock('/@/renderer/features/songs/routes/song-list-route', () => ({ default: () => null }));
vi.mock('/@/renderer/features/songs/components/song-list-infinite-table', () => ({
    SongListInfiniteTable: () => null,
}));
vi.mock('/@/renderer/features/radio/routes/radio-list-route', () => ({ default: () => null }));

import { loadAlbumListRoute, preloadRoute } from '/@/renderer/router/route-preload';
import { AppRoute } from '/@/renderer/router/routes';

beforeEach(() => {
    vi.clearAllMocks();
});

describe('route-preload', () => {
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

    it('prefetches radio list when preloading radio route', () => {
        preloadRoute(AppRoute.RADIO);

        expect(mocks.radioList).toHaveBeenCalledWith({
            query: undefined,
            serverId: 'srv-1',
        });
        expect(mocks.prefetchQuery).toHaveBeenCalledTimes(1);
    });
});
