import type { StreamingPlatform } from '/@/shared/backend/streaming';

import debounce from 'lodash/debounce';
import { ChangeEvent, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import styles from './search-header.module.css';

import {
    ONLINE_PLATFORM_ICONS,
    ONLINE_PLATFORM_LABELS,
} from '/@/renderer/components/item-list/item-table-list/columns/online-source-badge';
import {
    ALBUM_ARTIST_TABLE_COLUMNS,
    ALBUM_TABLE_COLUMNS,
    SEARCH_SONG_TABLE_COLUMNS,
} from '/@/renderer/components/item-list/item-table-list/default-columns';
import { PageHeader } from '/@/renderer/components/page-header/page-header';
import { FilterBar } from '/@/renderer/features/shared/components/filter-bar';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { ListConfigMenu } from '/@/renderer/features/shared/components/list-config-menu';
import { ListDisplayTypeToggleButton } from '/@/renderer/features/shared/components/list-display-type-toggle-button';
import { SearchInput } from '/@/renderer/features/shared/components/search-input';
import {
    type SourceIconTabItem,
    SourceIconTabs,
} from '/@/renderer/features/shared/components/source-icon-tabs';
import { isDesktop } from '/@/renderer/platform/runtime';
import { useOnlineSearchSettings } from '/@/renderer/store';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Stack } from '/@/shared/components/stack/stack';
import { Switch } from '/@/shared/components/switch/switch';
import { ItemListKey } from '/@/shared/types/types';

export type UnifiedSearchSource = 'all' | 'library' | StreamingPlatform;
export type UnifiedSearchTab = 'albums' | 'artists' | 'songs';

interface SearchHeaderProps {
    navigationId: string;
}

const ONLINE_PLATFORM_ORDER: StreamingPlatform[] = ['wy', 'tx', 'kg', 'bili'];
const TAB_CONFIG = {
    albums: { columns: ALBUM_TABLE_COLUMNS, listKey: ItemListKey.ALBUM },
    artists: { columns: ALBUM_ARTIST_TABLE_COLUMNS, listKey: ItemListKey.ALBUM_ARTIST },
    songs: { columns: SEARCH_SONG_TABLE_COLUMNS, listKey: ItemListKey.SEARCH_SONG },
} as const;

export const SearchHeader = ({ navigationId }: SearchHeaderProps) => {
    const { t } = useTranslation();
    const [searchParams, setSearchParams] = useSearchParams();

    const onlineSearch = useOnlineSearchSettings();
    const enabledOnlinePlatforms = useMemo(
        () => ONLINE_PLATFORM_ORDER.filter((code) => onlineSearch.platforms.includes(code)),
        [onlineSearch.platforms],
    );
    const onlineAvailable =
        isDesktop() && onlineSearch.enabled && enabledOnlinePlatforms.length > 0;

    const visibleSources = useMemo<UnifiedSearchSource[]>(
        () => (onlineAvailable ? ['all', 'library', ...enabledOnlinePlatforms] : ['library']),
        [enabledOnlinePlatforms, onlineAvailable],
    );

    const rawSource = (searchParams.get('source') ||
        searchParams.get('platform') ||
        'all') as UnifiedSearchSource;
    const source: UnifiedSearchSource = visibleSources.includes(rawSource)
        ? rawSource
        : visibleSources[0];
    const supportsEntities = source === 'all' || source === 'library';
    const rawTab = searchParams.get('tab') as null | UnifiedSearchTab;
    const activeTab: UnifiedSearchTab =
        supportsEntities && (rawTab === 'albums' || rawTab === 'artists') ? rawTab : 'songs';
    const tabConfig = TAB_CONFIG[activeTab];

    const urlQuery = searchParams.get('query') || '';
    const [inputValue, setInputValue] = useState(urlQuery);
    const musicOnly = searchParams.get('musicOnly') !== '0';
    const showBiliToggle =
        onlineAvailable && enabledOnlinePlatforms.includes('bili') && source === 'bili';

    useEffect(() => {
        setInputValue(urlQuery);
    }, [urlQuery]);

    const updateParams = (patch: Record<string, null | string>) => {
        const next = new URLSearchParams(searchParams);
        for (const [k, v] of Object.entries(patch)) {
            if (v === null) {
                next.delete(k);
            } else {
                next.set(k, v);
            }
        }
        setSearchParams(next, { replace: true, state: { navigationId } });
    };

    useEffect(() => {
        if (
            searchParams.has('scope') ||
            (searchParams.has('source') && !visibleSources.includes(rawSource))
        ) {
            const next = new URLSearchParams(searchParams);
            next.delete('scope');
            if (!visibleSources.includes(rawSource)) {
                next.delete('source');
                next.delete('platform');
            }
            setSearchParams(next, { replace: true, state: { navigationId } });
        }
    }, [navigationId, rawSource, searchParams, setSearchParams, visibleSources]);

    const commitQuery = useMemo(
        () =>
            debounce((value: string) => {
                updateParams({ query: value || null });
            }, 200),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [searchParams, navigationId],
    );

    useEffect(() => () => commitQuery.cancel(), [commitQuery]);

    const handleSearch = (e: ChangeEvent<HTMLInputElement>) => {
        const nextValue = e.target.value;
        setInputValue(nextValue);
        commitQuery(nextValue);
    };

    const sourceItems = useMemo<SourceIconTabItem[]>(
        () =>
            visibleSources.map((code) =>
                code === 'all'
                    ? {
                          icon: 'layers',
                          label: t('search.sourceAll', { defaultValue: 'All' }),
                          value: code,
                      }
                    : code === 'library'
                      ? {
                            icon: 'library',
                            label: t('search.sourceLibrary', { defaultValue: 'Library' }),
                            value: code,
                        }
                      : {
                            icon: ONLINE_PLATFORM_ICONS[code],
                            label: t(ONLINE_PLATFORM_LABELS[code]),
                            value: code,
                        },
            ),
        [t, visibleSources],
    );

    const hiddenPaginationOptions =
        activeTab === 'songs'
            ? {
                  grid: { itemsPerPage: { hidden: true }, pagination: { hidden: true } },
                  table: { itemsPerPage: { hidden: true }, pagination: { hidden: true } },
              }
            : undefined;

    return (
        <Stack gap={0}>
            <PageHeader>
                <div className={styles.headerGrid}>
                    <div className={styles.titleCell}>
                        <LibraryHeaderBar ignoreMaxWidth>
                            <LibraryHeaderBar.Title>
                                {t('common.search', { defaultValue: 'Search' })}
                            </LibraryHeaderBar.Title>
                            {onlineAvailable && (
                                <SourceIconTabs
                                    items={sourceItems}
                                    onChange={(val) =>
                                        updateParams({
                                            platform: null,
                                            scope: null,
                                            source: val === 'all' ? null : val,
                                            tab: val === 'all' || val === 'library' ? rawTab : null,
                                        })
                                    }
                                    value={source}
                                />
                            )}
                        </LibraryHeaderBar>
                    </div>
                    <div className={styles.controlsGrid}>
                        <div className={styles.searchBox}>
                            <SearchInput onChange={handleSearch} value={inputValue} />
                        </div>
                    </div>
                </div>
            </PageHeader>
            <FilterBar>
                <div className={styles.filterGrid}>
                    <div className={styles.tabsScroll}>
                        {supportsEntities && (
                            <SegmentedControl
                                className={styles.filterTabs}
                                data={[
                                    {
                                        label: t('entity.track', {
                                            count: 2,
                                            defaultValue: 'Tracks',
                                        }),
                                        value: 'songs',
                                    },
                                    {
                                        label: t('entity.album', {
                                            count: 2,
                                            defaultValue: 'Albums',
                                        }),
                                        value: 'albums',
                                    },
                                    {
                                        label: t('entity.artist', {
                                            count: 2,
                                            defaultValue: 'Artists',
                                        }),
                                        value: 'artists',
                                    },
                                ]}
                                onChange={(val) =>
                                    updateParams({ tab: val === 'songs' ? null : val })
                                }
                                size="sm"
                                value={activeTab}
                            />
                        )}
                        {showBiliToggle && (
                            <Switch
                                checked={musicOnly}
                                label={t('setting.onlineSearch.bilibiliMusicOnly')}
                                onChange={(e) =>
                                    updateParams({
                                        musicOnly: e.currentTarget.checked ? null : '0',
                                    })
                                }
                                size="xs"
                            />
                        )}
                    </div>
                    <div className={styles.filterActions}>
                        <ListDisplayTypeToggleButton listKey={tabConfig.listKey} />
                        <ListConfigMenu
                            listKey={tabConfig.listKey}
                            optionsConfig={hiddenPaginationOptions}
                            tableColumnsData={tabConfig.columns}
                        />
                    </div>
                </div>
            </FilterBar>
        </Stack>
    );
};
