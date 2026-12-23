import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { ErrorBoundary } from 'react-error-boundary';

import { useItemListColumnReorder } from '/@/renderer/components/item-list/helpers/use-item-list-column-reorder';
import { useItemListColumnResize } from '/@/renderer/components/item-list/helpers/use-item-list-column-resize';
import { ItemTableList } from '/@/renderer/components/item-list/item-table-list/item-table-list';
import { ItemTableListColumn } from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { ErrorFallback } from '/@/renderer/features/action-required/components/error-fallback';
import {
    isOnlineSong,
    ONLINE_BILI_SERVER_ID,
    parseBiliSongId,
    streamingTrackToSong,
} from '/@/renderer/features/search/utils/streaming-track-to-song';
import { localRecommendations } from '/@/renderer/features/similar-songs/local-recommendations';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { getServerById, useListSettings } from '/@/renderer/store';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { LibraryItem, Song } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

export type SimilarSongsListProps = {
    count?: number;
    fullScreen?: boolean;
    song: Song;
};

export const SimilarSongsList = ({ count, fullScreen, song }: SimilarSongsListProps) => {
    const online = isOnlineSong(song);
    const biliParsed = song._serverId === ONLINE_BILI_SERVER_ID ? parseBiliSongId(song.id) : null;

    const songQuery = useQuery(
        songsQueries.similar({
            options: {
                enabled: !online && Boolean(song?._serverId),
                gcTime: 1000 * 60 * 2,
                ...(fullScreen && { retry: false }),
            },
            query: {
                count,
                songId: song.id,
            },
            serverId: song?._serverId,
        }),
    );

    const biliRelatedQuery = useQuery({
        enabled: Boolean(biliParsed?.bvid && getDesktopBridge()?.hostBridge?.streaming),
        gcTime: 1000 * 60 * 5,
        queryFn: async () => {
            const items =
                (await getDesktopBridge()?.hostBridge?.streaming?.biliRelated(biliParsed!.bvid)) ??
                [];
            return (count ? items.slice(0, count) : items).map(streamingTrackToSong);
        },
        queryKey: ['streaming', 'biliRelated', biliParsed?.bvid, count ?? 'all'],
        staleTime: 1000 * 60 * 5,
    });

    const needsFallback = Boolean(
        fullScreen &&
        !online &&
        song._serverId &&
        (songQuery.isSuccess || songQuery.isError) &&
        !songQuery.data?.length,
    );
    const localQuery = useLocalRecommendations(song, count, needsFallback);
    const activeQuery = online ? biliRelatedQuery : needsFallback ? localQuery : songQuery;

    const { table } = useListSettings(ItemListKey.FULL_SCREEN);
    const { table: fullScreenTable } = useListSettings(ItemListKey.FULL_SCREEN);

    const { handleColumnReordered } = useItemListColumnReorder({
        itemListKey: ItemListKey.FULL_SCREEN,
    });

    const { handleColumnResized } = useItemListColumnResize({
        itemListKey: ItemListKey.FULL_SCREEN,
    });

    const tableData = useMemo(() => {
        return activeQuery.data || [];
    }, [activeQuery.data]);

    if (activeQuery.isLoading || activeQuery.isRefetching) {
        return <Spinner container size={25} />;
    }

    return (
        <ErrorBoundary FallbackComponent={ErrorFallback}>
            <ItemTableList
                autoFitColumns={table?.autoFitColumns}
                CellComponent={ItemTableListColumn}
                columns={table?.columns || []}
                data={tableData}
                enableAlternateRowColors={fullScreenTable?.enableAlternateRowColors}
                enableExpansion={false}
                enableHeader={fullScreenTable?.enableHeader}
                enableHorizontalBorders={fullScreenTable?.enableHorizontalBorders}
                enableRowHoverHighlight={fullScreenTable?.enableRowHoverHighlight}
                enableScrollShadow={false}
                enableSelection
                enableSelectionDialog={false}
                enableVerticalBorders={fullScreenTable?.enableVerticalBorders}
                itemType={LibraryItem.SONG}
                onColumnReordered={handleColumnReordered}
                onColumnResized={handleColumnResized}
                size={table?.size}
            />
        </ErrorBoundary>
    );
};

function useLocalRecommendations(song: Song, count: number | undefined, enabled: boolean) {
    const queryClient = useQueryClient();
    const musicFolderId = enabled ? getServerById(song._serverId)?.musicFolderId : undefined;
    return useQuery({
        enabled,
        gcTime: 120_000,
        queryFn: async () => {
            const ranked = await localRecommendations({
                currentSong: song,
                musicFolderId,
                onlySimilar: true,
                queryClient,
            });
            return ranked.slice(0, count ?? 50);
        },
        queryKey: ['localRecommendations', song._serverId, musicFolderId, song.id, count],
        retry: false,
        staleTime: 60_000,
    });
}
