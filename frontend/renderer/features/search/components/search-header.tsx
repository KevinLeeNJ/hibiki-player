import type { StreamingPlatform } from '/@/shared/backend/streaming';

import debounce from 'lodash/debounce';
import { ChangeEvent, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import styles from './search-header.module.css';

import { PageHeader } from '/@/renderer/components/page-header/page-header';
import { FilterBar } from '/@/renderer/features/shared/components/filter-bar';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { SearchInput } from '/@/renderer/features/shared/components/search-input';
import { isDesktop } from '/@/renderer/platform/runtime';
import { useOnlineSearchSettings } from '/@/renderer/store';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Stack } from '/@/shared/components/stack/stack';
import { Switch } from '/@/shared/components/switch/switch';

export type UnifiedSearchSource = 'all' | 'library' | StreamingPlatform;

interface SearchHeaderProps {
    navigationId: string;
}

const ONLINE_PLATFORM_ORDER: StreamingPlatform[] = ['wy', 'tx', 'kw', 'kg', 'mg', 'bili'];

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

    return (
        <Stack gap={0}>
            <PageHeader>
                <div className={styles.headerGrid}>
                    <div className={styles.titleCell}>
                        <LibraryHeaderBar ignoreMaxWidth>
                            <LibraryHeaderBar.Title>
                                {t('common.search', { defaultValue: 'Search' })}
                            </LibraryHeaderBar.Title>
                        </LibraryHeaderBar>
                    </div>
                    <div className={styles.controlsGrid}>
                        <div className={styles.searchBox}>
                            <SearchInput onChange={handleSearch} value={inputValue} />
                        </div>
                    </div>
                </div>
            </PageHeader>
            {onlineAvailable && (
                <FilterBar>
                    <div className={styles.filterGrid}>
                        <div className={styles.tabsScroll}>
                            <SegmentedControl
                                className={styles.filterTabs}
                                data={visibleSources.map((code) => ({
                                    label:
                                        code === 'all'
                                            ? t('search.sourceAll', { defaultValue: 'All' })
                                            : code === 'library'
                                              ? t('search.sourceLibrary', {
                                                    defaultValue: 'Library',
                                                })
                                              : t(`setting.onlineSearch.platforms.${code}`),
                                    value: code,
                                }))}
                                onChange={(val) =>
                                    updateParams({
                                        platform: null,
                                        scope: null,
                                        source: val === 'all' ? null : val,
                                    })
                                }
                                size="sm"
                                value={source}
                            />
                        </div>
                        {showBiliToggle && (
                            <div className={styles.filterActions}>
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
                            </div>
                        )}
                    </div>
                </FilterBar>
            )}
        </Stack>
    );
};
