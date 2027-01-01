import { UseSuspenseQueryOptions } from '@tanstack/react-query';
import { Suspense } from 'react';

import { api } from '/@/renderer/api';
import { useListContext } from '/@/renderer/context/list-context';
import {
    LibraryFilterSidebar,
    LibraryList,
    useListQuery,
} from '/@/renderer/features/shared/components/library-list-view';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { useSongListFilters } from '/@/renderer/features/songs/hooks/use-song-list-filters';
import { ItemListSettings, useCurrentServer, useListSettings } from '/@/renderer/store';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { LibraryItem, SongListQuery } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

const listKey = ItemListKey.SONG;
export type OverrideSongListQuery = Omit<Partial<SongListQuery>, 'limit' | 'startIndex'>;

export function SongListContent() {
    const settings = useListSettings(listKey);
    const { customFilters } = useListContext();
    return (
        <>
            <LibraryFilterSidebar itemType={LibraryItem.SONG} />
            <Suspense fallback={<Spinner container />}>
                <SongListView {...settings} overrideQuery={customFilters} />
            </Suspense>
        </>
    );
}
export function SongListView({
    overrideQuery,
    ...settings
}: ItemListSettings & { overrideQuery?: OverrideSongListQuery }) {
    const { id: serverId } = useCurrentServer();
    const { pageKey } = useListContext();
    const { query: filters } = useSongListFilters(pageKey as ItemListKey);
    const query = useListQuery(filters, overrideQuery);
    const itemsPerPage = settings.itemsPerPage ?? 100;
    const listCountQuery = songsQueries.listCount({
        query: { ...query, limit: itemsPerPage },
        serverId,
    }) as UseSuspenseQueryOptions<number, Error, number, readonly unknown[]>;
    return (
        <LibraryList
            enableSongGenreEnrichment
            listKey={listKey}
            loader={{
                eventKey: pageKey || listKey,
                itemsPerPage,
                itemType: LibraryItem.SONG,
                listCountQuery,
                listQueryFn: api.controller.getSongList,
                query,
                serverId,
            }}
            settings={settings}
            songQuery={query}
        />
    );
}
