import type { StreamingPlatform } from '/@/shared/backend/streaming';

import { hashKey, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { ErrorBoundary } from 'react-error-boundary';

import {
    buildBaseTableData,
    buildSimilarTableControls,
    isOnlineSeedSong,
    isSparseOnlineSong,
    MAX_SPARSE_REPAIR_COUNT,
    mergeRepairedSongs,
    repairSparseSongsBatch,
    resolveOnlineSeed,
} from './similar-songs-helpers';

import { useItemListColumnReorder } from '/@/renderer/components/item-list/helpers/use-item-list-column-reorder';
import { useItemListColumnResize } from '/@/renderer/components/item-list/helpers/use-item-list-column-resize';
import { ItemTableList } from '/@/renderer/components/item-list/item-table-list/item-table-list';
import { ItemTableListColumn } from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { ErrorFallback } from '/@/renderer/features/action-required/components/error-fallback';
import { getMusicStreamingPlatforms } from '/@/renderer/features/artists/api/merge-streaming';
import { useSongFeatures } from '/@/renderer/features/player/audio-player/audio-features';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { fullScreenRecommendations } from '/@/renderer/features/similar-songs/local-recommendations';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import {
    getServerById,
    useCurrentServerId,
    useListSettings,
    useOnlineSearchSettings,
} from '/@/renderer/store';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { getMediaVersion } from '/@/shared/lyrics/song-identity';
import { LibraryItem, Song } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

export type SimilarSongsListProps = {
    activeRowId?: string;
    count?: number;
    fullScreen?: boolean;
    song: Song;
};

export const SimilarSongsList = ({ activeRowId, count, song }: SimilarSongsListProps) => {
    const online = isOnlineSeedSong(song);
    const parsedOnline = online ? resolveOnlineSeed(song) : null;
    const currentServerId = useCurrentServerId();
    const onlineSearch = useOnlineSearchSettings();
    const bridge = getDesktopBridge();
    const player = usePlayer();
    const allowOnlineMixing = online || onlineSearch.mixIntoLibrary !== false;
    const platforms = useMemo(
        () =>
            getMusicStreamingPlatforms(
                onlineSearch.platforms,
                onlineSearch.enabled && allowOnlineMixing,
            ),
        [allowOnlineMixing, onlineSearch.enabled, onlineSearch.platforms],
    );
    const streamingRelatedQuery = useSimilarStreamingQuery(
        song,
        parsedOnline,
        online,
        platforms,
        count,
    );
    const libId = !online
        ? song._serverId
        : currentServerId?.startsWith('online:')
          ? ''
          : currentServerId || '';
    const libSeed = useMemo(
        () => (libId && online ? { ...song, _serverId: libId } : song),
        [libId, online, song],
    );
    const libraryQuery = useLibraryRecommendations(libSeed, count, Boolean(libId));
    const { table } = useListSettings(ItemListKey.FULL_SCREEN);
    const listOpt = { itemListKey: ItemListKey.FULL_SCREEN };
    const { handleColumnReordered } = useItemListColumnReorder(listOpt);
    const { handleColumnResized } = useItemListColumnResize(listOpt);

    const baseTableData = useMemo(
        () =>
            buildBaseTableData({
                count,
                librarySongs: libraryQuery.data,
                online,
                parsedOnline,
                runtimeInfo: bridge?.runtimeInfo,
                song,
                streamingItems: streamingRelatedQuery.data?.items,
            }),
        [
            bridge?.runtimeInfo,
            count,
            libraryQuery.data,
            online,
            parsedOnline,
            song,
            streamingRelatedQuery.data?.items,
        ],
    );
    const repairedMetadata = useSparseOnlineRepair(baseTableData, platforms);
    const tableData = useMemo(
        () => mergeRepairedSongs(baseTableData, repairedMetadata),
        [baseTableData, repairedMetadata],
    );
    const overrideControls = useMemo(
        () => buildSimilarTableControls(player, tableData),
        [player, tableData],
    );
    const isLoading =
        tableData.length === 0 &&
        (online ? streamingRelatedQuery.isLoading : libraryQuery.isLoading);

    if (isLoading) return <Spinner container size={25} />;

    return (
        <ErrorBoundary FallbackComponent={ErrorFallback}>
            <ItemTableList
                activeRowId={activeRowId ?? song.id}
                autoFitColumns={table?.autoFitColumns}
                CellComponent={ItemTableListColumn}
                columns={table?.columns || []}
                data={tableData}
                enableAlternateRowColors={table?.enableAlternateRowColors}
                enableExpansion={false}
                enableHeader={table?.enableHeader}
                enableHorizontalBorders={table?.enableHorizontalBorders}
                enableRowHoverHighlight={table?.enableRowHoverHighlight}
                enableScrollShadow={false}
                enableSelection
                enableSelectionDialog={false}
                enableVerticalBorders={table?.enableVerticalBorders}
                itemType={LibraryItem.SONG}
                onColumnReordered={handleColumnReordered}
                onColumnResized={handleColumnResized}
                overrideControls={overrideControls}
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
                { currentSong: song, musicFolderId, onlySimilar: true, queryClient, seedFeatures },
                count,
            ),
        queryKey: [...identity, Boolean(seedFeatures)],
        retry: false,
        staleTime: 60_000,
    });
}

function useSimilarStreamingQuery(
    song: Song,
    parsedOnline: null | { platform: StreamingPlatform; trackId: string },
    online: boolean,
    platforms: StreamingPlatform[],
    count?: number,
) {
    const streaming = getDesktopBridge()?.hostBridge?.streaming;
    const targetLimit = count ?? 30;
    return useQuery({
        enabled: Boolean(
            streaming &&
            song.name &&
            (online ? Boolean(parsedOnline || song.name) : platforms.length > 0),
        ),
        gcTime: 1000 * 60 * 5,
        queryFn: () =>
            streaming!.similarSongs({
                album: song.album || undefined,
                artist: song.artistName || song.artists?.[0]?.name || undefined,
                durationMs: song.duration ? Math.round(song.duration) : undefined,
                limit: targetLimit,
                platform: parsedOnline?.platform,
                platforms,
                title: song.name,
                trackId: parsedOnline?.trackId,
            }),
        queryKey: [
            'streaming',
            'similarSongs',
            parsedOnline?.platform ?? 'lib',
            parsedOnline?.trackId ?? song.id,
            song.name,
            song.artistName,
            platforms.join(','),
            targetLimit,
        ],
        retry: false,
        staleTime: 1000 * 60 * 5,
    });
}

function useSparseOnlineRepair(baseSongs: Song[], platforms: StreamingPlatform[]) {
    const bridge = getDesktopBridge();
    const metadata = bridge?.hostBridge?.metadata;
    const streaming = bridge?.hostBridge?.streaming;
    const sparseSongs = useMemo(
        () => baseSongs.filter(isSparseOnlineSong).slice(0, MAX_SPARSE_REPAIR_COUNT),
        [baseSongs],
    );
    const canRepair = sparseSongs.length > 0 && Boolean(metadata?.enrich || streaming?.search);

    const { data } = useQuery({
        enabled: canRepair,
        gcTime: 1000 * 60 * 5,
        queryFn: ({ signal }) =>
            repairSparseSongsBatch(sparseSongs, platforms, streaming, bridge?.runtimeInfo, signal),
        queryKey: [
            'similarSongs',
            'sparseRepair',
            sparseSongs.map((s) => `${s.id}:${s.duration}:${s.album}:${s.artistName}`).join('|'),
            platforms.join(','),
        ],
        retry: false,
        staleTime: 1000 * 60 * 5,
    });

    return data;
}
