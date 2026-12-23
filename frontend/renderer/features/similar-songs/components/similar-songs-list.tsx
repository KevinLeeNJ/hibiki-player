import { hashKey, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { ErrorBoundary } from 'react-error-boundary';

import { useItemListColumnReorder } from '/@/renderer/components/item-list/helpers/use-item-list-column-reorder';
import { useItemListColumnResize } from '/@/renderer/components/item-list/helpers/use-item-list-column-resize';
import { ItemTableList } from '/@/renderer/components/item-list/item-table-list/item-table-list';
import { ItemTableListColumn } from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { ErrorFallback } from '/@/renderer/features/action-required/components/error-fallback';
import { useSongFeatures } from '/@/renderer/features/player/audio-player/audio-features';
import {
    isOnlineSong,
    ONLINE_BILI_SERVER_ID,
    parseBiliSongId,
    streamingTrackToSong,
} from '/@/renderer/features/search/utils/streaming-track-to-song';
import { fullScreenRecommendations } from '/@/renderer/features/similar-songs/local-recommendations';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { getServerById, useListSettings } from '/@/renderer/store';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { getMediaVersion } from '/@/shared/lyrics/song-identity';
import { LibraryItem, Song } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

export type SimilarSongsListProps = {
    count?: number;
    fullScreen?: boolean;
    song: Song;
};

export const SimilarSongsList = ({ count, song }: SimilarSongsListProps) => {
    const online = isOnlineSong(song);
    const biliParsed = song._serverId === ONLINE_BILI_SERVER_ID ? parseBiliSongId(song.id) : null;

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

    const libraryQuery = useLibraryRecommendations(song, count, !online && Boolean(song._serverId));
    const activeQuery = online ? biliRelatedQuery : libraryQuery;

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

    if (activeQuery.isLoading) {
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

function useLibraryRecommendations(song: Song, count: number | undefined, enabled: boolean) {
    const queryClient = useQueryClient();
    const seedFeatures = useSongFeatures(song, enabled);
    const musicFolderId = enabled ? getServerById(song._serverId)?.musicFolderId : undefined;
    const identity = [
        'localRecommendations',
        song._serverId,
        musicFolderId,
        song.id,
        getMediaVersion(song),
        count,
    ];
    return useQuery({
        enabled,
        gcTime: 120_000,
        placeholderData: (previous, query) =>
            query && hashKey(query.queryKey.slice(0, -1)) === hashKey(identity)
                ? previous
                : undefined,
        queryFn: () =>
            fullScreenRecommendations(
                {
                    currentSong: song,
                    musicFolderId,
                    onlySimilar: true,
                    queryClient,
                    seedFeatures,
                },
                count,
            ),
        queryKey: [...identity, Boolean(seedFeatures)],
        retry: false,
        staleTime: 60_000,
    });
}
