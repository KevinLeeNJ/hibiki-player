import { UseSuspenseQueryOptions } from '@tanstack/react-query';
import { Suspense } from 'react';

import { api } from '/@/renderer/api';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { useArtistListFilters } from '/@/renderer/features/artists/hooks/use-artist-list-filters';
import { LibraryList } from '/@/renderer/features/shared/components/library-list-view';
import { ItemListSettings, useCurrentServer, useListSettings } from '/@/renderer/store';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { LibraryItem } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

const listKey = ItemListKey.ARTIST;
export function ArtistListContent() {
    const settings = useListSettings(listKey);
    return (
        <Suspense fallback={<Spinner container />}>
            <ArtistListView {...settings} />
        </Suspense>
    );
}

function ArtistListView(settings: ItemListSettings) {
    const { id: serverId } = useCurrentServer();
    const { query } = useArtistListFilters();
    const itemsPerPage = settings.itemsPerPage ?? 100;
    const listCountQuery = artistsQueries.artistListCount({
        query: { ...query, limit: itemsPerPage },
        serverId,
    }) as UseSuspenseQueryOptions<number, Error, number, readonly unknown[]>;
    return (
        <LibraryList
            listKey={listKey}
            loader={{
                eventKey: listKey,
                itemsPerPage,
                itemType: LibraryItem.ARTIST,
                listCountQuery,
                listQueryFn: api.controller.getArtistList,
                query,
                serverId,
            }}
            settings={settings}
        />
    );
}
