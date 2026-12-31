import { Portal } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, useLocation, useNavigate, useSearchParams } from 'react-router';

import styles from './action-bar.module.css';
import { RecentSearches, useRecentSearches } from './recent-searches';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { useEnrichedArtistAvatar } from '/@/renderer/features/metadata-enrichment/use-metadata-enrichment';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { searchQueries } from '/@/renderer/features/search/api/search-api';
import {
    isPlayableOnlineTrack,
    streamingTrackToSong,
} from '/@/renderer/features/search/utils/streaming-track-to-song';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { AppRoute } from '/@/renderer/router/routes';
import { useCommandPalette, useCurrentServerId, useOnlineSearchSettings } from '/@/renderer/store';
import { StreamingPlatform, StreamingTrack } from '/@/shared/backend/streaming';
import { LIQUID_EASE } from '/@/shared/components/animations/animation-props';
import { Icon } from '/@/shared/components/icon/icon';
import { BaseImage } from '/@/shared/components/image/image';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { AlbumArtist, LibraryItem } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';
import { buildLocalCoverCacheUrl } from '/@/shared/utils/cover-cache-url';

type SearchScope = 'albums' | 'all' | 'artists' | 'songs';

const PLATFORM_LABELS: Record<StreamingPlatform, string> = {
    bili: 'setting.onlineSearch.platforms.bili',
    kg: 'setting.onlineSearch.platforms.kg',
    tx: 'setting.onlineSearch.platforms.tx',
    wy: 'setting.onlineSearch.platforms.wy',
};

function InlineArtistRow({ artist, onSelect }: { artist: AlbumArtist; onSelect: () => void }) {
    const [primaryFailed, setPrimaryFailed] = useState(false);
    const [enrichedFailed, setEnrichedFailed] = useState(false);
    const { avatarUrl } = useEnrichedArtistAvatar(artist.name, true);
    const useEnriched = Boolean(avatarUrl && !enrichedFailed);

    return (
        <button className={styles.searchRow} onClick={onSelect} type="button">
            <div className={styles.searchThumb}>
                <ItemImage
                    enableDebounce={false}
                    enableViewport={false}
                    id={useEnriched || primaryFailed ? undefined : artist.imageId}
                    itemType={LibraryItem.ALBUM_ARTIST}
                    onError={() => {
                        if (useEnriched) {
                            setEnrichedFailed(true);
                        } else if (!primaryFailed) {
                            setPrimaryFailed(true);
                        }
                    }}
                    src={useEnriched ? avatarUrl : undefined}
                    type="table"
                />
            </div>
            <div className={styles.searchRowMeta}>
                <span className={styles.searchRowTitle}>{artist.name}</span>
            </div>
        </button>
    );
}

function InlineOnlineTrackRow({
    onSelect,
    track,
}: {
    onSelect: () => void;
    track: StreamingTrack;
}) {
    const { t } = useTranslation();
    const bridge = getDesktopBridge();
    const coverSrc = track.coverUrl
        ? buildLocalCoverCacheUrl(
              track.coverUrl,
              `stream:${track.platform}:${track.id}`,
              bridge?.runtimeInfo,
              'normal',
          )
        : undefined;
    const artistsLabel = track.artists.join(' · ');

    return (
        <button className={styles.searchRow} onClick={onSelect} type="button">
            <div className={styles.searchThumb}>
                <BaseImage enableViewport={false} src={coverSrc} unloaderIcon="emptySongImage" />
            </div>
            <div className={styles.searchRowMeta}>
                <span className={styles.searchRowTitle}>{track.title}</span>
                <span className={styles.searchRowSub}>
                    {artistsLabel ? `${artistsLabel} · ` : ''}
                    <span className={styles.searchPlatformTag}>
                        {t(PLATFORM_LABELS[track.platform])}
                    </span>
                </span>
            </div>
        </button>
    );
}

export const InlineSidebarSearch = () => {
    const serverId = useCurrentServerId();
    return <LibrarySearch key={serverId} serverId={serverId} />;
};

const LibrarySearch = ({ serverId }: { serverId: string }) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();
    const [searchParams, setSearchParams] = useSearchParams();
    const history = useRecentSearches(serverId);
    const { addToQueueByData } = usePlayer();
    const { open: openCommandPalette } = useCommandPalette();

    const isOnSearchPage = location.pathname.startsWith('/search');
    const urlQuery = isOnSearchPage ? searchParams.get('query') || '' : '';
    const [query, setQuery] = useState(urlQuery);
    const [scope, setScope] = useState<SearchScope>('all');
    const [isOpen, setIsOpen] = useState(false);
    const [debouncedQuery] = useDebouncedValue(query.trim(), 220);

    useEffect(() => {
        if (isOnSearchPage) {
            setQuery(urlQuery);
        }
    }, [isOnSearchPage, urlQuery]);
    const [dropdownPos, setDropdownPos] = useState<null | {
        left: number;
        top: number;
        width: number;
    }>(null);
    const wrapperRef = useRef<HTMLDivElement>(null);
    const dropdownRef = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
        if (!isOpen) {
            setDropdownPos(null);
            return undefined;
        }

        const updatePosition = () => {
            const wrapper = wrapperRef.current;
            if (!wrapper) return;
            const rect = wrapper.getBoundingClientRect();
            const width = Math.min(
                Math.max(rect.width, 280),
                Math.max(220, window.innerWidth - rect.left - 16),
            );
            setDropdownPos({
                left: rect.left,
                top: rect.bottom + 6,
                width,
            });
        };

        updatePosition();

        const resizeObserver =
            typeof ResizeObserver !== 'undefined' && wrapperRef.current
                ? new ResizeObserver(updatePosition)
                : null;
        if (wrapperRef.current && resizeObserver) {
            resizeObserver.observe(wrapperRef.current);
        }

        window.addEventListener('resize', updatePosition);
        window.addEventListener('scroll', updatePosition, true);

        return () => {
            resizeObserver?.disconnect();
            window.removeEventListener('resize', updatePosition);
            window.removeEventListener('scroll', updatePosition, true);
        };
    }, [isOpen]);

    useEffect(() => {
        if (!isOpen) return;
        const handleOutside = (event: MouseEvent) => {
            const target = event.target as Node;
            const insideWrapper = Boolean(wrapperRef.current?.contains(target));
            const insideDropdown = Boolean(dropdownRef.current?.contains(target));
            if (!insideWrapper && !insideDropdown) {
                setIsOpen(false);
            }
        };
        document.addEventListener('mousedown', handleOutside);
        return () => document.removeEventListener('mousedown', handleOutside);
    }, [isOpen]);

    const searchQuery = useQuery({
        ...searchQueries.search({
            options: {
                enabled: Boolean(serverId && debouncedQuery.length > 0),
                staleTime: 30_000,
            },
            query: {
                albumArtistLimit: scope === 'all' || scope === 'artists' ? 4 : 0,
                albumArtistStartIndex: 0,
                albumLimit: scope === 'all' || scope === 'albums' ? 4 : 0,
                albumStartIndex: 0,
                query: debouncedQuery,
                songLimit: scope === 'all' || scope === 'songs' ? 5 : 0,
                songStartIndex: 0,
            },
            serverId,
        }),
    });

    const streamingApi = getDesktopBridge()?.hostBridge?.streaming;
    const onlineSearch = useOnlineSearchSettings();
    const showOnlineSection =
        (scope === 'all' || scope === 'songs') &&
        Boolean(streamingApi) &&
        onlineSearch.enabled &&
        onlineSearch.platforms.length > 0;

    const onlineSearchQuery = useQuery({
        enabled: Boolean(showOnlineSection && debouncedQuery.length > 0),
        queryFn: async () =>
            (await streamingApi?.search({
                limit: 5,
                musicOnly: true,
                page: 1,
                platform: 'all',
                platforms: onlineSearch.platforms,
                query: debouncedQuery,
            })) ?? { errors: [], hasMore: false, items: [], page: 1 },
        queryKey: ['streaming', 'inline-search', debouncedQuery, onlineSearch.platforms.join(',')],
        staleTime: 1000 * 60 * 2,
    });

    const selectResult = () => {
        history.record(debouncedQuery);
        setIsOpen(false);
    };

    const handleGoFullSearch = (value = query) => {
        const trimmed = value.trim();
        if (!trimmed) return;
        history.record(trimmed);
        setQuery(trimmed);
        const itemType =
            scope === 'albums'
                ? LibraryItem.ALBUM
                : scope === 'artists'
                  ? LibraryItem.ALBUM_ARTIST
                  : LibraryItem.SONG;
        setIsOpen(false);
        navigate(
            `${generatePath(AppRoute.SEARCH, { itemType })}?query=${encodeURIComponent(trimmed)}`,
        );
    };

    const songs = searchQuery.data?.songs || [];
    const albums = searchQuery.data?.albums || [];
    const artists = searchQuery.data?.albumArtists || [];
    const hasResults = songs.length > 0 || albums.length > 0 || artists.length > 0;
    const onlineTracks = onlineSearchQuery.data?.items || [];
    const hasOnlineResults = onlineTracks.length > 0;
    const hasAnySourceResult = hasResults || hasOnlineResults;
    const isAnyFetching =
        searchQuery.isFetching || (showOnlineSection && onlineSearchQuery.isFetching);
    const shouldShowDivider =
        showOnlineSection &&
        (hasResults || hasOnlineResults || onlineSearchQuery.isFetching || searchQuery.isFetching);

    const quickNavItems = [
        { icon: 'album' as const, label: t('page.albumList.title'), to: AppRoute.LIBRARY_ALBUMS },
        { icon: 'itemSong' as const, label: t('page.trackList.title'), to: AppRoute.LIBRARY_SONGS },
        {
            icon: 'artist' as const,
            label: t('page.albumArtistList.title'),
            to: AppRoute.LIBRARY_ALBUM_ARTISTS,
        },
        { icon: 'playlist' as const, label: t('page.home.playlists'), to: AppRoute.PLAYLISTS },
        {
            icon: 'genre' as const,
            label: t('entity.genre', { count: 2 }),
            to: AppRoute.LIBRARY_GENRES,
        },
    ];

    const scopeItems: Array<{ id: SearchScope; label: string }> = [
        { id: 'all', label: t('common.all', { defaultValue: 'All' }) },
        { id: 'songs', label: t('entity.track', { count: 2 }) },
        { id: 'albums', label: t('entity.album', { count: 2 }) },
        { id: 'artists', label: t('entity.artist', { count: 2 }) },
    ];

    return (
        <div className={styles.searchWrap} data-tour="sidebar-search" ref={wrapperRef}>
            <TextInput
                classNames={{
                    input: styles.searchInput,
                    wrapper: styles.searchInputWrapper,
                }}
                data-search-input="true"
                leftSection={<Icon icon="search" size="sm" />}
                onChange={(event) => {
                    setQuery(event.currentTarget.value);
                    setIsOpen(true);
                }}
                onClick={() => setIsOpen(true)}
                onFocus={() => setIsOpen(true)}
                onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                        setIsOpen(false);
                        event.currentTarget.blur();
                    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                        handleGoFullSearch();
                    }
                }}
                placeholder={t('common.search')}
                rightSection={
                    query ? (
                        <button
                            aria-label="Clear search"
                            className={styles.searchClearBtn}
                            onClick={() => {
                                setQuery('');
                                setIsOpen(true);
                                wrapperRef.current?.querySelector('input')?.focus();
                                if (isOnSearchPage) {
                                    const next = new URLSearchParams(searchParams);
                                    next.delete('query');
                                    setSearchParams(next, { replace: true });
                                }
                            }}
                            type="button"
                        >
                            <Icon icon="x" size="xs" />
                        </button>
                    ) : undefined
                }
                value={query}
            />

            <Portal>
                <AnimatePresence>
                    {isOpen && dropdownPos && (
                        <motion.div
                            animate={{ opacity: 1, scale: 1, y: 0 }}
                            className={styles.searchDropdown}
                            exit={{ opacity: 0, scale: 0.98, y: -4 }}
                            initial={{ opacity: 0, scale: 0.98, y: -4 }}
                            ref={dropdownRef}
                            style={{
                                left: dropdownPos.left,
                                top: dropdownPos.top,
                                transformOrigin: 'top left',
                                width: dropdownPos.width,
                            }}
                            transition={{ duration: 0.18, ease: LIQUID_EASE }}
                        >
                            <div className={styles.searchScopeRow}>
                                {scopeItems.map((item) => (
                                    <button
                                        className={clsx(
                                            styles.searchScopeBtn,
                                            scope === item.id && styles.searchScopeBtnActive,
                                        )}
                                        key={item.id}
                                        onClick={() => setScope(item.id)}
                                        type="button"
                                    >
                                        {item.label}
                                    </button>
                                ))}
                            </div>

                            {!query.trim() ? (
                                <div className={styles.searchResultsScroll}>
                                    <RecentSearches
                                        history={history}
                                        onSelect={handleGoFullSearch}
                                    />
                                    <div className={styles.searchSection}>
                                        {quickNavItems.map((item) => (
                                            <button
                                                className={styles.searchRow}
                                                key={item.to}
                                                onClick={() => {
                                                    setIsOpen(false);
                                                    navigate(item.to);
                                                }}
                                                type="button"
                                            >
                                                <Icon icon={item.icon} size="sm" />
                                                <span className={styles.searchRowTitle}>
                                                    {item.label}
                                                </span>
                                            </button>
                                        ))}
                                        <button
                                            className={styles.searchRow}
                                            onClick={() => {
                                                setIsOpen(false);
                                                openCommandPalette();
                                            }}
                                            type="button"
                                        >
                                            <Icon icon="keyboard" size="sm" />
                                            <span className={styles.searchRowTitle}>
                                                {t('common.commandPalette', {
                                                    defaultValue: 'Command Palette',
                                                })}
                                            </span>
                                        </button>
                                    </div>
                                </div>
                            ) : query.trim() !== debouncedQuery ? (
                                <div className={styles.searchEmpty}>
                                    {t('common.loading', { defaultValue: 'Searching...' })}
                                </div>
                            ) : !isAnyFetching && !hasAnySourceResult ? (
                                <div className={styles.searchEmpty}>
                                    {t('common.noResultsFromQuery', { defaultValue: 'No results' })}
                                </div>
                            ) : (
                                <div className={styles.searchResultsScroll}>
                                    {searchQuery.isFetching ? (
                                        <div className={styles.searchLibraryEmpty}>
                                            {t('common.loading', { defaultValue: 'Searching...' })}
                                        </div>
                                    ) : !hasResults ? (
                                        <div className={styles.searchLibraryEmpty}>
                                            {t('setting.onlineSearch.libraryNoResults', {
                                                defaultValue: 'No matching items in library',
                                            })}
                                        </div>
                                    ) : (
                                        <>
                                            {songs.length > 0 && (
                                                <div className={styles.searchSection}>
                                                    <div className={styles.searchSectionTitle}>
                                                        {t('entity.track', { count: 2 })}
                                                    </div>
                                                    {songs.map((song) => (
                                                        <button
                                                            className={styles.searchRow}
                                                            key={song.id}
                                                            onClick={() => {
                                                                addToQueueByData([song], Play.NOW);
                                                                selectResult();
                                                            }}
                                                            type="button"
                                                        >
                                                            <div className={styles.searchThumb}>
                                                                <ItemImage
                                                                    enableDebounce={false}
                                                                    enableViewport={false}
                                                                    id={song.imageId}
                                                                    itemType={LibraryItem.SONG}
                                                                    type="table"
                                                                />
                                                            </div>
                                                            <div className={styles.searchRowMeta}>
                                                                <span
                                                                    className={
                                                                        styles.searchRowTitle
                                                                    }
                                                                >
                                                                    {song.name}
                                                                </span>
                                                                <span
                                                                    className={styles.searchRowSub}
                                                                >
                                                                    {song.artistName ||
                                                                        song.albumArtistName}
                                                                </span>
                                                            </div>
                                                        </button>
                                                    ))}
                                                </div>
                                            )}

                                            {albums.length > 0 && (
                                                <div className={styles.searchSection}>
                                                    <div className={styles.searchSectionTitle}>
                                                        {t('entity.album', { count: 2 })}
                                                    </div>
                                                    {albums.map((album) => (
                                                        <button
                                                            className={styles.searchRow}
                                                            key={album.id}
                                                            onClick={() => {
                                                                selectResult();
                                                                navigate(
                                                                    generatePath(
                                                                        AppRoute.LIBRARY_ALBUMS_DETAIL,
                                                                        {
                                                                            albumId: album.id,
                                                                        },
                                                                    ),
                                                                    { state: { item: album } },
                                                                );
                                                            }}
                                                            type="button"
                                                        >
                                                            <div className={styles.searchThumb}>
                                                                <ItemImage
                                                                    enableDebounce={false}
                                                                    enableViewport={false}
                                                                    id={album.imageId}
                                                                    itemType={LibraryItem.ALBUM}
                                                                    type="table"
                                                                />
                                                            </div>
                                                            <div className={styles.searchRowMeta}>
                                                                <span
                                                                    className={
                                                                        styles.searchRowTitle
                                                                    }
                                                                >
                                                                    {album.name}
                                                                </span>
                                                                <span
                                                                    className={styles.searchRowSub}
                                                                >
                                                                    {album.albumArtistName}
                                                                </span>
                                                            </div>
                                                        </button>
                                                    ))}
                                                </div>
                                            )}

                                            {artists.length > 0 && (
                                                <div className={styles.searchSection}>
                                                    <div className={styles.searchSectionTitle}>
                                                        {t('entity.artist', { count: 2 })}
                                                    </div>
                                                    {artists.map((artist) => (
                                                        <InlineArtistRow
                                                            artist={artist}
                                                            key={artist.id}
                                                            onSelect={() => {
                                                                selectResult();
                                                                navigate(
                                                                    generatePath(
                                                                        AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL,
                                                                        {
                                                                            albumArtistId:
                                                                                artist.id,
                                                                        },
                                                                    ),
                                                                    { state: { item: artist } },
                                                                );
                                                            }}
                                                        />
                                                    ))}
                                                </div>
                                            )}
                                        </>
                                    )}

                                    {shouldShowDivider && (
                                        <div
                                            className={styles.searchSourceDivider}
                                            role="separator"
                                        />
                                    )}

                                    {showOnlineSection && (
                                        <div className={styles.searchSection}>
                                            <div className={styles.searchSectionHeader}>
                                                <span className={styles.searchSectionTitle}>
                                                    {t('setting.onlineSearch.online', {
                                                        defaultValue: 'Online',
                                                    })}
                                                </span>
                                                <button
                                                    className={styles.searchSectionMore}
                                                    onClick={() => handleGoFullSearch()}
                                                    type="button"
                                                >
                                                    {t('setting.onlineSearch.viewAllOnline', {
                                                        defaultValue: 'View all online',
                                                    })}
                                                </button>
                                            </div>
                                            {onlineSearchQuery.isFetching ? (
                                                <div className={styles.searchLibraryEmpty}>
                                                    {t('common.loading', {
                                                        defaultValue: 'Searching...',
                                                    })}
                                                </div>
                                            ) : onlineTracks.length > 0 ? (
                                                onlineTracks.map((track) => (
                                                    <InlineOnlineTrackRow
                                                        key={`${track.platform}:${track.id}`}
                                                        onSelect={() => {
                                                            selectResult();
                                                            if (isPlayableOnlineTrack(track)) {
                                                                addToQueueByData(
                                                                    [streamingTrackToSong(track)],
                                                                    Play.NOW,
                                                                );
                                                                return;
                                                            }
                                                            navigate(
                                                                `${generatePath(AppRoute.SEARCH, { itemType: LibraryItem.SONG })}?query=${encodeURIComponent(debouncedQuery)}&source=${track.platform}`,
                                                            );
                                                        }}
                                                        track={track}
                                                    />
                                                ))
                                            ) : (
                                                <div className={styles.searchLibraryEmpty}>
                                                    {t('setting.onlineSearch.noResults', {
                                                        defaultValue: 'No online tracks found.',
                                                    })}
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    <button
                                        className={styles.searchAllAction}
                                        onClick={() => handleGoFullSearch()}
                                        type="button"
                                    >
                                        <span>
                                            {t('action.viewMore', {
                                                defaultValue: 'View all results',
                                            })}
                                        </span>
                                        <Icon icon="arrowRightS" size="sm" />
                                    </button>
                                </div>
                            )}
                        </motion.div>
                    )}
                </AnimatePresence>
            </Portal>
        </div>
    );
};
