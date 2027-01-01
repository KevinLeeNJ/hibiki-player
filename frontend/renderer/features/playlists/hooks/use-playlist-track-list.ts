import { useEffect, useMemo } from 'react';

import { applyClientSideSongFilters } from '../song-filters';

import { useListContext } from '/@/renderer/context/list-context';
import { usePlaylistSongListFilters } from '/@/renderer/features/playlists/hooks/use-playlist-song-list-filters';
import { useListRefreshTick } from '/@/renderer/features/shared/hooks/use-list-refresh-tick';
import { useSearchTermFilter } from '/@/renderer/features/shared/hooks/use-search-term-filter';
import { createFuseForLibraryItem } from '/@/renderer/features/shared/utils';
import { sortSongList } from '/@/shared/api/utils';
import {
    LibraryItem,
    PlaylistSongListResponse,
    Song,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';
export { applyClientSideSongFilters } from '../song-filters';

export function usePlaylistTrackList(data: PlaylistSongListResponse | undefined): {
    sortedAndFilteredSongs: Song[];
    totalCount: number;
} {
    const { setItemCount, setListData } = useListContext();
    const { searchTerm } = useSearchTermFilter();
    const { query } = usePlaylistSongListFilters();
    const refreshTick = useListRefreshTick(ItemListKey.PLAYLIST_SONG);

    const filteredSongs = useMemo(() => {
        const raw = data?.items ?? [];
        return applyClientSideSongFilters(raw, query as Record<string, unknown>);
    }, [data?.items, query]);

    const searching = Boolean(searchTerm?.trim());
    const songFuse = useMemo(
        () => (searching ? createFuseForLibraryItem(filteredSongs, LibraryItem.SONG) : null),
        [filteredSongs, searching],
    );

    const sortedAndFilteredSongs = useMemo(() => {
        if (songFuse && searchTerm) {
            return songFuse.search(searchTerm).map((result) => result.item);
        }
        const sortBy = (query.sortBy as SongListSort) ?? SongListSort.ID;
        const sortOrder = (query.sortOrder as SortOrder) ?? SortOrder.ASC;
        return sortSongList(filteredSongs, sortBy, sortOrder);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- refreshTick intentionally re-shuffles random sort on list refresh
    }, [filteredSongs, query.sortBy, query.sortOrder, searchTerm, songFuse, refreshTick]);

    const totalCount = sortedAndFilteredSongs.length;

    useEffect(() => {
        setListData?.(sortedAndFilteredSongs);
        setItemCount?.(totalCount);
    }, [query, searchTerm, setListData, setItemCount, sortedAndFilteredSongs, totalCount]);

    return { sortedAndFilteredSongs, totalCount };
}
