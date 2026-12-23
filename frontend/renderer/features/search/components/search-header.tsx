import debounce from 'lodash/debounce';
import { ChangeEvent, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, useNavigate, useParams, useSearchParams } from 'react-router';

import styles from './search-header.module.css';

import {
    ALBUM_ARTIST_TABLE_COLUMNS,
    ALBUM_TABLE_COLUMNS,
    SONG_TABLE_COLUMNS,
} from '/@/renderer/components/item-list/item-table-list/default-columns';
import { PageHeader } from '/@/renderer/components/page-header/page-header';
import { FilterBar } from '/@/renderer/features/shared/components/filter-bar';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import {
    ListConfigMenu,
    SONG_DISPLAY_TYPES,
} from '/@/renderer/features/shared/components/list-config-menu';
import { SearchInput } from '/@/renderer/features/shared/components/search-input';
import { isDesktop } from '/@/renderer/platform/runtime';
import { AppRoute } from '/@/renderer/router/routes';
import { useOnlineSearchSettings } from '/@/renderer/store';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Stack } from '/@/shared/components/stack/stack';
import { Switch } from '/@/shared/components/switch/switch';
import { LibraryItem } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

interface SearchHeaderProps {
    navigationId: string;
}

const ONLINE_PLATFORMS = ['all', 'wy', 'tx', 'kw', 'kg', 'mg', 'bili'] as const;

export const SearchHeader = ({ navigationId }: SearchHeaderProps) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { itemType } = useParams() as { itemType: LibraryItem };
    const [searchParams, setSearchParams] = useSearchParams();

    const onlineSearch = useOnlineSearchSettings();
    const onlineAvailable =
        isDesktop() && onlineSearch.enabled && onlineSearch.platforms.length > 0;
    const rawScope = searchParams.get('scope') === 'online' ? 'online' : 'library';
    const scope = onlineAvailable ? rawScope : 'library';
    const platform = searchParams.get('platform') || 'all';
    const musicOnly = searchParams.get('musicOnly') !== '0';
    const visiblePlatforms = ONLINE_PLATFORMS.filter(
        (code) => code === 'all' || onlineSearch.platforms.includes(code),
    );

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
        if (!onlineAvailable && rawScope === 'online') {
            const next = new URLSearchParams(searchParams);
            next.delete('scope');
            setSearchParams(next, { replace: true, state: { navigationId } });
        }
    }, [onlineAvailable, rawScope, searchParams, setSearchParams, navigationId]);

    const handleSearch = debounce((e: ChangeEvent<HTMLInputElement>) => {
        updateParams({ query: e.target.value });
    }, 200);

    const listConfigMenuProps = {
        [LibraryItem.ALBUM]: {
            listKey: ItemListKey.ALBUM,
            tableColumnsData: ALBUM_TABLE_COLUMNS,
        },
        [LibraryItem.ALBUM_ARTIST]: {
            listKey: ItemListKey.ALBUM_ARTIST,
            tableColumnsData: ALBUM_ARTIST_TABLE_COLUMNS,
        },
        [LibraryItem.SONG]: {
            displayTypes: SONG_DISPLAY_TYPES,
            listKey: ItemListKey.SONG,
            tableColumnsData: SONG_TABLE_COLUMNS,
        },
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
                        {onlineAvailable && (
                            <SegmentedControl
                                className={styles.scopeToggle}
                                data={[
                                    { label: t('setting.onlineSearch.library'), value: 'library' },
                                    { label: t('setting.onlineSearch.online'), value: 'online' },
                                ]}
                                onChange={(val) =>
                                    updateParams({
                                        scope: val === 'online' ? 'online' : null,
                                    })
                                }
                                size="sm"
                                value={scope}
                            />
                        )}
                        <div className={styles.searchBox}>
                            <SearchInput
                                defaultValue={searchParams.get('query') || ''}
                                onChange={handleSearch}
                            />
                        </div>
                    </div>
                </div>
            </PageHeader>
            <FilterBar>
                {scope === 'online' ? (
                    <div className={styles.filterGrid}>
                        <div className={styles.tabsScroll}>
                            <SegmentedControl
                                className={styles.filterTabs}
                                data={visiblePlatforms.map((code) => ({
                                    label:
                                        code === 'all'
                                            ? t('setting.onlineSearch.allPlatforms')
                                            : t(`setting.onlineSearch.platforms.${code}`),
                                    value: code,
                                }))}
                                onChange={(val) =>
                                    updateParams({
                                        platform: val === 'all' ? null : val,
                                    })
                                }
                                size="sm"
                                value={platform}
                            />
                        </div>
                        <div className={styles.filterActions}>
                            {(platform === 'all' || platform === 'bili') && (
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
                    </div>
                ) : (
                    <div className={styles.filterGrid}>
                        <div className={styles.tabsScroll}>
                            <SegmentedControl
                                className={styles.filterTabs}
                                data={[
                                    {
                                        label: t('entity.track', { count: 2 }),
                                        value: LibraryItem.SONG,
                                    },
                                    {
                                        label: t('entity.album', { count: 2 }),
                                        value: LibraryItem.ALBUM,
                                    },
                                    {
                                        label: t('entity.artist', { count: 2 }),
                                        value: LibraryItem.ALBUM_ARTIST,
                                    },
                                ]}
                                onChange={(val) =>
                                    navigate(
                                        {
                                            pathname: generatePath(AppRoute.SEARCH, {
                                                itemType: val as LibraryItem,
                                            }),
                                            search: searchParams.toString(),
                                        },
                                        { replace: true, state: { navigationId } },
                                    )
                                }
                                size="sm"
                                value={itemType}
                            />
                        </div>
                        <div className={styles.filterActions}>
                            <ListConfigMenu {...listConfigMenuProps[itemType]} />
                        </div>
                    </div>
                )}
            </FilterBar>
        </Stack>
    );
};
