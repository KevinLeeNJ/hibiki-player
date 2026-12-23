import type {
    ItemControls,
    ItemTableListColumnConfig,
} from '/@/renderer/components/item-list/types';
import type { StreamingPlatform, StreamingTrack } from '/@/shared/backend/streaming';

import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import styles from './online-search-results.module.css';

import { ItemTableList } from '/@/renderer/components/item-list/item-table-list/item-table-list';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { useUserSourceStatus } from '/@/renderer/features/search/api/use-user-source-status';
import {
    type OnlineSearchRow,
    streamingTrackToTableRow,
} from '/@/renderer/features/search/utils/streaming-track-to-song';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { useListSettings, useOnlineSearchSettings, usePlayButtonBehavior } from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { LibraryItem } from '/@/shared/types/domain-types';
import { ItemListKey, TableColumn } from '/@/shared/types/types';
import { buildLocalCoverCacheUrl } from '/@/shared/utils/cover-cache-url';

const PLATFORM_LABELS: Record<StreamingPlatform, string> = {
    bili: 'setting.onlineSearch.platforms.bili',
    kg: 'setting.onlineSearch.platforms.kg',
    kw: 'setting.onlineSearch.platforms.kw',
    mg: 'setting.onlineSearch.platforms.mg',
    tx: 'setting.onlineSearch.platforms.tx',
    wy: 'setting.onlineSearch.platforms.wy',
};

const ONLINE_SEARCH_COLUMNS: ItemTableListColumnConfig[] = [
    {
        align: 'center',
        autoSize: false,
        id: TableColumn.ROW_INDEX,
        isEnabled: true,
        pinned: null,
        width: 52,
    },
    {
        align: 'start',
        autoSize: true,
        id: TableColumn.TITLE_COMBINED,
        isEnabled: true,
        pinned: null,
        width: 340,
    },
    {
        align: 'center',
        autoSize: false,
        id: TableColumn.DURATION,
        isEnabled: true,
        pinned: null,
        width: 84,
    },
    {
        align: 'start',
        autoSize: true,
        id: TableColumn.ALBUM,
        isEnabled: true,
        pinned: null,
        width: 200,
    },
    {
        align: 'start',
        autoSize: false,
        id: TableColumn.ONLINE_SOURCE,
        isEnabled: true,
        pinned: null,
        width: 180,
    },
    {
        align: 'center',
        autoSize: false,
        id: TableColumn.RELEASE_YEAR,
        isEnabled: true,
        pinned: null,
        width: 76,
    },
    {
        align: 'end',
        autoSize: false,
        id: TableColumn.ONLINE_ACTIONS,
        isEnabled: true,
        pinned: null,
        width: 156,
    },
];

export function OnlineSearchResults() {
    const { t } = useTranslation();
    const { addToQueueByData } = usePlayer();
    const playButtonBehavior = usePlayButtonBehavior();
    const songListSettings = useListSettings(ItemListKey.SONG);
    const [searchParams] = useSearchParams();
    const query = (searchParams.get('query') || '').trim();
    const platform = (searchParams.get('platform') || 'all') as 'all' | StreamingPlatform;
    const musicOnly = searchParams.get('musicOnly') !== '0';
    const [page, setPage] = useState(1);
    const [items, setItems] = useState<StreamingTrack[]>([]);

    useEffect(() => {
        setPage(1);
        setItems([]);
    }, [query, platform, musicOnly]);

    const onlineSearch = useOnlineSearchSettings();
    const bridge = getDesktopBridge();
    const canSearchOnline =
        onlineSearch.enabled &&
        onlineSearch.platforms.length > 0 &&
        Boolean(bridge?.hostBridge?.streaming);
    const source = useUserSourceStatus(Boolean(query && canSearchOnline && platform !== 'bili'));
    const activePlatforms = platform === 'all' ? onlineSearch.platforms : [platform];

    const { data, isFetching } = useQuery({
        enabled: Boolean(query && canSearchOnline),
        queryFn: async () =>
            (await bridge?.hostBridge?.streaming?.search({
                limit: 20,
                musicOnly,
                page,
                platform,
                platforms: activePlatforms,
                query,
            })) ?? { errors: [], hasMore: false, items: [], page },
        queryKey: [
            'streaming',
            'search',
            query,
            platform,
            activePlatforms.join(','),
            musicOnly,
            page,
        ],
        staleTime: 1000 * 60 * 2,
    });

    useEffect(() => {
        if (!data) return;
        setItems((prev) => {
            if (page === 1) return data.items;
            const seen = new Set(prev.map((x) => `${x.platform}:${x.id}`));
            return [...prev, ...data.items.filter((x) => !seen.has(`${x.platform}:${x.id}`))];
        });
    }, [data, page]);

    const tableRows = useMemo<OnlineSearchRow[]>(
        () =>
            items.map((track) => {
                const coverSrc = track.coverUrl
                    ? buildLocalCoverCacheUrl(
                          track.coverUrl,
                          `stream:${track.platform}:${track.id}`,
                          bridge?.runtimeInfo,
                          'normal',
                      )
                    : null;
                return streamingTrackToTableRow(track, coverSrc, source.data);
            }),
        [bridge?.runtimeInfo, items, source.data],
    );

    const handleDoubleClick = useCallback<NonNullable<ItemControls['onDoubleClick']>>(
        ({ item }) => {
            const row = item as OnlineSearchRow | undefined;
            if (row?._playableSong) {
                addToQueueByData([row._playableSong], playButtonBehavior);
            }
        },
        [addToQueueByData, playButtonBehavior],
    );

    const handleMore = useCallback<NonNullable<ItemControls['onMore']>>(({ event, item }) => {
        const row = item as OnlineSearchRow | undefined;
        if (event && row?._playableSong) {
            event.preventDefault();
            event.stopPropagation();
            void ContextMenuController.call({
                cmd: { items: [row._playableSong], type: LibraryItem.SONG },
                event,
            });
        }
    }, []);

    const overrideControls = useMemo<Partial<ItemControls>>(
        () => ({
            onDoubleClick: handleDoubleClick,
            onMore: handleMore,
        }),
        [handleDoubleClick, handleMore],
    );

    if (!query) {
        return <div className={styles.emptyState}>{t('setting.onlineSearch.emptyPrompt')}</div>;
    }

    if (isFetching && items.length === 0) {
        return <Spinner container />;
    }

    const failedLabels = (data?.errors ?? []).map((e) => t(PLATFORM_LABELS[e.platform])).join(', ');

    return (
        <div className={styles.container}>
            {!source.isLoading && tableRows.some((row) => !row._playableSong) && (
                <div className={styles.warningBanner}>{t('setting.onlineSearch.sourceNeeded')}</div>
            )}
            {failedLabels && (
                <div className={styles.warningBanner}>
                    {t('setting.onlineSearch.partialFailure', { platforms: failedLabels })}
                </div>
            )}
            {tableRows.length === 0 ? (
                <div className={styles.emptyState}>{t('setting.onlineSearch.noResults')}</div>
            ) : (
                <div className={styles.tableWrap}>
                    <ItemTableList
                        autoFitColumns
                        columns={ONLINE_SEARCH_COLUMNS}
                        data={tableRows}
                        enableAlternateRowColors={songListSettings.table.enableAlternateRowColors}
                        enableDrag={false}
                        enableHeader
                        enableHorizontalBorders={songListSettings.table.enableHorizontalBorders}
                        enableRowHoverHighlight
                        enableSelection={false}
                        enableSelectionDialog={false}
                        enableVerticalBorders={songListSettings.table.enableVerticalBorders}
                        itemType={LibraryItem.SONG}
                        overrideControls={overrideControls}
                        size={songListSettings.table.size}
                    />
                </div>
            )}
            {data?.hasMore && (
                <Group className={styles.loadMoreRow} justify="center">
                    <Button
                        loading={isFetching}
                        onClick={() => setPage((p) => p + 1)}
                        size="compact-md"
                        variant="default"
                    >
                        {t('setting.onlineSearch.loadMore')}
                    </Button>
                </Group>
            )}
        </div>
    );
}
