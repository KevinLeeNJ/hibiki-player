import { useMemo } from 'react';

import { useLibraryListFilters } from '/@/renderer/features/shared/hooks/use-library-list-filters';
import { FILTER_KEYS } from '/@/renderer/features/shared/utils';
import { useAppStore, useAppStoreActions } from '/@/renderer/store/app.store';
import { parseArrayParam } from '/@/renderer/utils/query-params';
import { SongListSort } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

const { SONG } = FILTER_KEYS;

export const usePlaylistSongListFilters = () => {
    const albumArtistIdsMode = useAppStore((state) => state.albumArtistIdsMode);
    const artistIdsMode = useAppStore((state) => state.artistIdsMode);
    const genreIdsMode = useAppStore((state) => state.genreIdsMode);
    const { setAlbumArtistIdsMode, setArtistIdsMode, setGenreIdsMode } = useAppStoreActions();
    const { actions, params, query, setSearchTerm } = useLibraryListFilters<SongListSort>(
        ItemListKey.PLAYLIST_SONG,
        SongListSort.ID,
    );
    const playlistQuery = useMemo(
        () => ({
            ...query,
            [SONG.ALBUM_ARTIST_IDS]: parseArrayParam(params, SONG.ALBUM_ARTIST_IDS),
            [SONG.ALBUM_ARTIST_IDS_MODE]: albumArtistIdsMode,
            [SONG.ARTIST_IDS_MODE]: artistIdsMode,
            [SONG.GENRE_ID_MODE]: genreIdsMode,
        }),
        [albumArtistIdsMode, artistIdsMode, genreIdsMode, params, query],
    );
    const setters = useMemo(
        () => ({
            clear: actions.clear(SONG.ALBUM_ARTIST_IDS),
            setAlbumArtistIds: actions.setter<string[]>(SONG.ALBUM_ARTIST_IDS),
        }),
        [actions],
    );

    return {
        ...actions.common,
        ...setters,
        query: playlistQuery,
        setAlbumArtistIdsMode,
        setArtistIdsMode,
        setCustom: actions.mergeCustom,
        setGenreIdsMode,
        setSearchTerm,
    };
};
