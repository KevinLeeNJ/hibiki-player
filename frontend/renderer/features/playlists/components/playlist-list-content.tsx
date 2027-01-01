import { useQuery, UseSuspenseQueryOptions } from '@tanstack/react-query';
import { Suspense, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, useNavigate } from 'react-router';

import { api } from '/@/renderer/api';
import { ItemControls } from '/@/renderer/components/item-list/types';
import { useListContext } from '/@/renderer/context/list-context';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    parseOnlinePlaylistId,
    useAllOnlinePlaylists,
} from '/@/renderer/features/playlists/api/online-playlists';
import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';
import { usePlaylistListFilters } from '/@/renderer/features/playlists/hooks/use-playlist-list-filters';
import { streamingTrackToSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import { LibraryList } from '/@/renderer/features/shared/components/library-list-view';
import { StaticItemList } from '/@/renderer/features/shared/components/static-item-list';
import { searchLibraryItems } from '/@/renderer/features/shared/utils';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { AppRoute } from '/@/renderer/router/routes';
import { ItemListSettings, useCurrentServer, useListSettings } from '/@/renderer/store';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { toast } from '/@/shared/components/toast/toast';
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
    const { t } = useTranslation();
    const navigate = useNavigate();
    const player = usePlayer();
    const { id: serverId } = useCurrentServer();
    const { query } = usePlaylistListFilters();
    const { setItemCount } = useListContext();
    const { nonLikedRows } = useAllOnlinePlaylists();
    const itemsPerPage = settings.itemsPerPage ?? 100;

    const libraryPlaylistsQuery = useQuery({
        ...playlistsQueries.list({
            query: {
                ...query,
                startIndex: 0,
            },
            serverId,
        }),
        enabled: nonLikedRows.length > 0 && Boolean(serverId),
    });

    const filteredOnlineRows = useMemo(() => {
        if (!query.searchTerm?.trim()) return nonLikedRows;
        return searchLibraryItems(nonLikedRows, query.searchTerm, LibraryItem.PLAYLIST);
    }, [nonLikedRows, query.searchTerm]);

    const combinedRows = useMemo(
        () => [...(libraryPlaylistsQuery.data?.items ?? []), ...filteredOnlineRows],
        [filteredOnlineRows, libraryPlaylistsQuery.data?.items],
    );

    useEffect(() => {
        if (nonLikedRows.length > 0 && !libraryPlaylistsQuery.isLoading) {
            setItemCount?.(combinedRows.length);
        }
    }, [combinedRows.length, libraryPlaylistsQuery.isLoading, nonLikedRows.length, setItemCount]);

    const overrideControls = useMemo<Partial<ItemControls>>(
        () => ({
            onDoubleClick: ({ item }) => {
                if (!item?.id) return;
                navigate(generatePath(AppRoute.PLAYLISTS_DETAIL_SONGS, { playlistId: item.id }), {
                    state: { item },
                });
            },
            onPlay: ({ item, playType }) => {
                const onlineRef = parseOnlinePlaylistId(item?.id);
                if (!onlineRef) {
                    if (item?.id) {
                        player.addToQueueByFetch(
                            serverId,
                            [item.id],
                            LibraryItem.PLAYLIST,
                            playType,
                        );
                    }
                    return;
                }
                const streaming = getDesktopBridge()?.hostBridge?.streaming;
                if (!streaming) return;
                void streaming
                    .playlistTracks(onlineRef.platform, onlineRef.playlistId)
                    .then((res) => {
                        const queue = (res?.tracks ?? []).map(streamingTrackToSong);
                        if (queue.length > 0) player.addToQueueByData(queue, playType);
                    })
                    .catch((err) => {
                        toast.error({
                            message: err instanceof Error ? err.message : t('error.genericError'),
                        });
                    });
            },
        }),
        [navigate, player, serverId, t],
    );

    if (nonLikedRows.length > 0) {
        if (libraryPlaylistsQuery.isLoading) {
            return <Spinner container />;
        }
        return (
            <StaticItemList
                data={combinedRows}
                itemType={LibraryItem.PLAYLIST}
                listKey={listKey}
                overrideControls={overrideControls}
            />
        );
    }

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
