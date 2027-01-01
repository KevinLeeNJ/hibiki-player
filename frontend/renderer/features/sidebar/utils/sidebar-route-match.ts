import { matchPath, useLocation } from 'react-router';

import { AppRoute } from '/@/renderer/router/routes';
import { useCollections, useSidebarPlaylistList } from '/@/renderer/store';
import { getFilterQueryStringFromSearchParams } from '/@/renderer/utils/query-params';
import { LibraryItem, SavedCollection } from '/@/shared/types/domain-types';

export const normalizePathname = (path: string): string => {
    if (!path || path === '/') {
        return '/';
    }
    return path.replace(/\/+$/, '') || '/';
};

export const getActiveCollectionId = (
    pathname: string,
    search: string,
    collections: SavedCollection[] | undefined,
): null | string => {
    if (!collections || collections.length === 0) {
        return null;
    }

    const currentPath = normalizePathname(pathname);
    const currentFilterQuery = getFilterQueryStringFromSearchParams(new URLSearchParams(search));

    for (const collection of collections) {
        const targetPath = normalizePathname(
            collection.type === LibraryItem.ALBUM
                ? AppRoute.LIBRARY_ALBUMS
                : AppRoute.LIBRARY_SONGS,
        );
        const collectionFilterQuery = collection.filterQueryString ?? '';
        if (currentPath === targetPath && currentFilterQuery === collectionFilterQuery) {
            return collection.id;
        }
    }

    return null;
};

const safeDecodeURIComponent = (value: string): string => {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
};

export const isPlaylistRouteActive = (pathname: string, playlistId: string): boolean => {
    const normalized = normalizePathname(pathname);
    const detailMatch = matchPath(AppRoute.PLAYLISTS_DETAIL_SONGS, normalized);
    if (detailMatch?.params.playlistId) {
        return safeDecodeURIComponent(detailMatch.params.playlistId) === playlistId;
    }

    const baseMatch = matchPath('/playlists/:playlistId', normalized);
    if (baseMatch?.params.playlistId) {
        return safeDecodeURIComponent(baseMatch.params.playlistId) === playlistId;
    }

    return false;
};

export const isSidebarRouteActive = ({
    collections,
    pathname,
    route,
    search,
    sidebarPlaylistList = true,
}: {
    collections?: SavedCollection[];
    pathname: string;
    route?: string;
    search: string;
    sidebarPlaylistList?: boolean;
}): boolean => {
    if (!route) {
        return false;
    }

    const currentPath = normalizePathname(pathname);
    const targetPath = normalizePathname(route);

    if (targetPath === AppRoute.HOME) {
        return currentPath === AppRoute.HOME;
    }

    // Single-vertical-bar invariant: when a saved collection matches the current URL,
    // suppress the parent library Albums/Tracks active indicator.
    if (
        (targetPath === AppRoute.LIBRARY_ALBUMS || targetPath === AppRoute.LIBRARY_SONGS) &&
        getActiveCollectionId(currentPath, search, collections) !== null
    ) {
        return false;
    }

    // Single-vertical-bar invariant: when viewing a specific playlist and the sidebar
    // playlist list is visible, only the specific playlist row lights up.
    if (targetPath === AppRoute.PLAYLISTS) {
        if (currentPath === AppRoute.PLAYLISTS) {
            return true;
        }
        if (currentPath.startsWith(`${AppRoute.PLAYLISTS}/`)) {
            return !sidebarPlaylistList;
        }
        return false;
    }

    if (targetPath === '/search' || targetPath.startsWith('/search/')) {
        return currentPath === '/search' || currentPath.startsWith('/search/');
    }

    return currentPath === targetPath || currentPath.startsWith(`${targetPath}/`);
};

export const useIsSidebarRouteActive = (route?: string): boolean => {
    const location = useLocation();
    const collections = useCollections();
    const sidebarPlaylistList = useSidebarPlaylistList();

    return isSidebarRouteActive({
        collections,
        pathname: location.pathname,
        route,
        search: location.search,
        sidebarPlaylistList,
    });
};
