import { UseSuspenseQueryOptions } from '@tanstack/react-query';
import { Suspense } from 'react';

import { api } from '/@/renderer/api';
import { genresQueries } from '/@/renderer/features/genres/api/genres-api';
import { useGenreListFilters } from '/@/renderer/features/genres/hooks/use-genre-list-filters';
import { LibraryList } from '/@/renderer/features/shared/components/library-list-view';
import { ItemListSettings, useCurrentServer, useListSettings } from '/@/renderer/store';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { LibraryItem } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

const listKey = ItemListKey.GENRE;
export function GenreListContent() {
    const settings = useListSettings(listKey);
    return (
        <Suspense fallback={<Spinner container />}>
            <GenreListView {...settings} />
        </Suspense>
    );
}

function GenreListView(settings: ItemListSettings) {
    const { id: serverId } = useCurrentServer();
    const { query } = useGenreListFilters();
    const itemsPerPage = settings.itemsPerPage ?? 100;
    const listCountQuery = genresQueries.listCount({
        query,
        serverId,
    }) as UseSuspenseQueryOptions<number, Error, number, readonly unknown[]>;
    return (
        <LibraryList
            listKey={listKey}
            loader={{
                eventKey: listKey,
                itemsPerPage,
                itemType: LibraryItem.GENRE,
                listCountQuery,
                listQueryFn: api.controller.getGenreList,
                query,
                serverId,
            }}
            settings={settings}
        />
    );
}
