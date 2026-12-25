import { useMemo } from 'react';

import { useLibraryListFilters } from '/@/renderer/features/shared/hooks/use-library-list-filters';
import { FILTER_KEYS } from '/@/renderer/features/shared/utils';
import { parseBooleanParam } from '/@/renderer/utils/query-params';
import { AlbumListSort } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

const { ALBUM, SHARED } = FILTER_KEYS;

export const useAlbumListFilters = (listKey = ItemListKey.ALBUM) => {
    const { actions, params, query, setSearchTerm } = useLibraryListFilters<AlbumListSort>(
        listKey,
        AlbumListSort.NAME,
    );
    const { setArtistIds, ...common } = actions.common;
    const albumQuery = useMemo(
        () => ({
            ...query,
            [ALBUM.COMPILATION]: parseBooleanParam(params, ALBUM.COMPILATION),
            [ALBUM.RECENTLY_PLAYED]: parseBooleanParam(params, ALBUM.RECENTLY_PLAYED),
        }),
        [params, query],
    );
    const setters = useMemo(
        () => ({
            clear: actions.clear(ALBUM.COMPILATION, ALBUM.RECENTLY_PLAYED, SHARED.SEARCH_TERM),
            setCompilation: actions.setter<boolean>(ALBUM.COMPILATION),
            setRecentlyPlayed: actions.setter<boolean>(ALBUM.RECENTLY_PLAYED),
        }),
        [actions],
    );

    return {
        ...common,
        ...setters,
        query: albumQuery,
        setAlbumArtist: setArtistIds,
        setCustom: actions.mergeCustom,
        setSearchTerm,
    };
};
