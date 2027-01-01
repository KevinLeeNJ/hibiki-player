import { UseSuspenseQueryOptions } from '@tanstack/react-query';
import { Suspense } from 'react';

import { api } from '/@/renderer/api';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { useAlbumArtistListFilters } from '/@/renderer/features/artists/hooks/use-album-artist-list-filters';
import {
    LibraryList,
    useListQuery,
} from '/@/renderer/features/shared/components/library-list-view';
import { ItemListSettings, useCurrentServer, useListSettings } from '/@/renderer/store';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { AlbumArtistListQuery, LibraryItem } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

const listKey = ItemListKey.ALBUM_ARTIST;
export type OverrideAlbumArtistListQuery = Omit<AlbumArtistListQuery, 'limit' | 'startIndex'>;

export function AlbumArtistListContent() {
    const settings = useListSettings(listKey);
    return (
        <Suspense fallback={<Spinner container />}>
            <AlbumArtistListView {...settings} />
        </Suspense>
    );
}
export function AlbumArtistListView({
    overrideQuery,
    ...settings
}: ItemListSettings & { overrideQuery?: OverrideAlbumArtistListQuery }) {
    const { id: serverId } = useCurrentServer();
    const { query: filters } = useAlbumArtistListFilters();
    const query = useListQuery(filters, overrideQuery);
    const itemsPerPage = settings.itemsPerPage ?? 100;
    const listCountQuery = artistsQueries.albumArtistListCount({
        query: { ...query, limit: itemsPerPage },
        serverId,
    }) as UseSuspenseQueryOptions<number, Error, number, readonly unknown[]>;
    return (
        <LibraryList
            listKey={listKey}
            loader={{
                eventKey: listKey,
                itemsPerPage,
                itemType: LibraryItem.ALBUM_ARTIST,
                listCountQuery,
                listQueryFn: api.controller.getAlbumArtistList,
                query,
                serverId,
            }}
            settings={settings}
        />
    );
}
