import { describe, expect, it, vi } from 'vitest';

vi.mock('/@/renderer/store', () => ({
    useCollections: () => [],
    useSidebarPlaylistList: () => true,
}));

import {
    getActiveCollectionId,
    isPlaylistRouteActive,
    isSidebarRouteActive,
    normalizePathname,
} from '/@/renderer/features/sidebar/utils/sidebar-route-match';
import { AppRoute } from '/@/renderer/router/routes';
import { LibraryItem, SavedCollection } from '/@/shared/types/domain-types';

const collections: SavedCollection[] = [
    {
        filterQueryString: 'favorite=true',
        id: 'col-fav-albums',
        name: 'Favorite Albums',
        type: LibraryItem.ALBUM,
    },
    {
        filterQueryString: '',
        id: 'col-all-songs',
        name: 'All Tracks Collection',
        type: LibraryItem.SONG,
    },
];

describe('sidebar-route-match', () => {
    it('normalizes trailing slashes while preserving root', () => {
        expect(normalizePathname('/')).toBe('/');
        expect(normalizePathname('/library/albums/')).toBe('/library/albums');
        expect(normalizePathname('/library/albums///')).toBe('/library/albums');
    });

    it('matches Home strictly on root path only', () => {
        expect(
            isSidebarRouteActive({
                pathname: '/',
                route: AppRoute.HOME,
                search: '',
            }),
        ).toBe(true);
        expect(
            isSidebarRouteActive({
                pathname: '/library/albums/123',
                route: AppRoute.HOME,
                search: '',
            }),
        ).toBe(false);
    });

    it('maps detail sub-routes to their owning library section without collisions', () => {
        expect(
            isSidebarRouteActive({
                pathname: '/library/albums/123',
                route: AppRoute.LIBRARY_ALBUMS,
                search: '',
            }),
        ).toBe(true);
        expect(
            isSidebarRouteActive({
                pathname: '/library/albums/dummy/123',
                route: AppRoute.LIBRARY_ALBUMS,
                search: '',
            }),
        ).toBe(true);
        expect(
            isSidebarRouteActive({
                pathname: '/library/album-artists/456/discography',
                route: AppRoute.LIBRARY_ALBUM_ARTISTS,
                search: '',
            }),
        ).toBe(true);
        expect(
            isSidebarRouteActive({
                pathname: '/library/album-artists/456/discography',
                route: AppRoute.LIBRARY_ARTISTS,
                search: '',
            }),
        ).toBe(false);
        expect(
            isSidebarRouteActive({
                pathname: '/library/artists/789/songs',
                route: AppRoute.LIBRARY_ARTISTS,
                search: '',
            }),
        ).toBe(true);
        expect(
            isSidebarRouteActive({
                pathname: '/library/genres/rock',
                route: AppRoute.LIBRARY_GENRES,
                search: '',
            }),
        ).toBe(true);
        expect(
            isSidebarRouteActive({
                pathname: '/search/album',
                route: '/search/song',
                search: '',
            }),
        ).toBe(true);
    });

    it('enforces single-vertical-bar exclusivity for playlists and collections', () => {
        expect(
            isSidebarRouteActive({
                pathname: '/playlists',
                route: AppRoute.PLAYLISTS,
                search: '',
                sidebarPlaylistList: true,
            }),
        ).toBe(true);
        expect(
            isSidebarRouteActive({
                pathname: '/playlists/p1/songs',
                route: AppRoute.PLAYLISTS,
                search: '',
                sidebarPlaylistList: true,
            }),
        ).toBe(false);
        expect(
            isSidebarRouteActive({
                pathname: '/playlists/p1/songs',
                route: AppRoute.PLAYLISTS,
                search: '',
                sidebarPlaylistList: false,
            }),
        ).toBe(true);

        expect(isPlaylistRouteActive('/playlists/p1/songs', 'p1')).toBe(true);
        expect(isPlaylistRouteActive('/playlists/p1/songs', 'p2')).toBe(false);
        expect(isPlaylistRouteActive('/playlists/my%20list/songs', 'my list')).toBe(true);

        expect(getActiveCollectionId('/library/albums', '?favorite=true', collections)).toBe(
            'col-fav-albums',
        );
        expect(
            isSidebarRouteActive({
                collections,
                pathname: '/library/albums',
                route: AppRoute.LIBRARY_ALBUMS,
                search: '?favorite=true',
            }),
        ).toBe(false);
        expect(
            isSidebarRouteActive({
                collections,
                pathname: '/library/albums',
                route: AppRoute.LIBRARY_ALBUMS,
                search: '?sortBy=name',
            }),
        ).toBe(true);
    });
});
