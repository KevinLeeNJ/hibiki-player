import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { ErrorBoundary } from 'react-error-boundary';

import { useItemListColumnReorder } from '/@/renderer/components/item-list/helpers/use-item-list-column-reorder';
import { useItemListColumnResize } from '/@/renderer/components/item-list/helpers/use-item-list-column-resize';
import { ItemTableList } from '/@/renderer/components/item-list/item-table-list/item-table-list';
import { ItemTableListColumn } from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { ErrorFallback } from '/@/renderer/features/action-required/components/error-fallback';
import {
    isOnlineSong,
    parseBiliSongId,
    streamingTrackToSong,
} from '/@/renderer/features/search/utils/streaming-track-to-song';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { useListSettings } from '/@/renderer/store';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { LibraryItem, Song } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

export type SimilarSongsListProps = {
    count?: number;
    fullScreen?: boolean;
    song: Song;
};

export const SimilarSongsList = ({ count, song }: SimilarSongsListProps) => {
    const isBili = isOnlineSong(song);
    const biliParsed = isBili ? parseBiliSongId(song.id) : null;

    const songQuery = useQuery(
        songsQueries.similar({
            options: {
                enabled: !isBili && Boolean(song?._serverId),
                gcTime: 1000 * 60 * 2,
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

    const activeQuery = isBili ? biliRelatedQuery : songQuery;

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
