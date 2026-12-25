import { UseSuspenseQueryOptions } from '@tanstack/react-query';
import { Suspense } from 'react';

import { api } from '/@/renderer/api';
import { useListContext } from '/@/renderer/context/list-context';
import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { useAlbumListFilters } from '/@/renderer/features/albums/hooks/use-album-list-filters';
import { isOnlineArtistId } from '/@/renderer/features/artists/api/merge-streaming';
import {
    LibraryFilterSidebar,
    LibraryList,
    useListQuery,
} from '/@/renderer/features/shared/components/library-list-view';
import { ItemListSettings, useCurrentServer, useListSettings } from '/@/renderer/store';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { AlbumListQuery, LibraryItem } from '/@/shared/types/domain-types';
import { ItemListKey, ListDisplayType } from '/@/shared/types/types';

const listKey = ItemListKey.ALBUM;
export type OverrideAlbumListQuery = Omit<Partial<AlbumListQuery>, 'limit' | 'startIndex'>;

export function AlbumListContent() {
    const settings = useListSettings(listKey);
    const { customFilters, id } = useListContext();
    if (isOnlineArtistId(id)) {
        return null;
    }
    return (
        <>
            <LibraryFilterSidebar itemType={LibraryItem.ALBUM} />
            <Suspense fallback={<Spinner container />}>
                <AlbumListView {...settings} overrideQuery={customFilters} />
            </Suspense>
        </>
    );
}
export function AlbumListView({
    overrideQuery,
    ...settings
}: ItemListSettings & { overrideQuery?: OverrideAlbumListQuery }) {
    const { id: serverId } = useCurrentServer();
    const { pageKey } = useListContext();
    const { query: filters } = useAlbumListFilters(pageKey as ItemListKey);
    const query = useListQuery(filters, overrideQuery);
    const itemsPerPage = settings.itemsPerPage ?? 100;
    const listCountQuery = albumQueries.listCount({
        query:
            settings.display === ListDisplayType.DETAIL ? query : { ...query, limit: itemsPerPage },
        serverId,
    }) as UseSuspenseQueryOptions<number, Error, number, readonly unknown[]>;
    return (
        <LibraryList
            listKey={listKey}
            loader={{
                eventKey: pageKey || listKey,
                itemsPerPage,
                itemType: LibraryItem.ALBUM,
                listCountQuery,
                listQueryFn: api.controller.getAlbumList,
                query,
                serverId,
            }}
            settings={settings}
        />
    );
}
