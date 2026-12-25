import { UseSuspenseQueryOptions } from '@tanstack/react-query';
import { Suspense } from 'react';

import { api } from '/@/renderer/api';
import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';
import { usePlaylistListFilters } from '/@/renderer/features/playlists/hooks/use-playlist-list-filters';
import { LibraryList } from '/@/renderer/features/shared/components/library-list-view';
import { ItemListSettings, useCurrentServer, useListSettings } from '/@/renderer/store';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { LibraryItem } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

const listKey = ItemListKey.PLAYLIST;
export function PlaylistListContent() {
    const settings = useListSettings(listKey);
    return (
        <Suspense fallback={<Spinner container />}>
            <PlaylistListView {...settings} />
        </Suspense>
    );
}

function PlaylistListView(settings: ItemListSettings) {
    const { id: serverId } = useCurrentServer();
    const { query } = usePlaylistListFilters();
    const itemsPerPage = settings.itemsPerPage ?? 100;
    const listCountQuery = playlistsQueries.listCount({
        query,
        serverId,
    }) as UseSuspenseQueryOptions<number, Error, number, readonly unknown[]>;
    return (
        <LibraryList
            listKey={listKey}
            loader={{
                eventKey: listKey,
                itemsPerPage,
                itemType: LibraryItem.PLAYLIST,
                listCountQuery,
                listQueryFn: api.controller.getPlaylistList,
                query,
                serverId,
            }}
            settings={settings}
        />
    );
}
