import type { StreamingPlatform, StreamingTrack } from '/@/shared/backend/streaming';

import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import type { UnifiedSearchSource } from './search-header';

import { UnifiedAlbumsSection, UnifiedArtistsSection } from './unified-entity-sections';
import styles from './unified-search-content.module.css';
import { UnifiedTrackRow } from './unified-track-row';

import { api } from '/@/renderer/api';
import { ONLINE_PLATFORM_LABELS } from '/@/renderer/components/item-list/item-table-list/columns/online-source-badge';
import { useUserSourceStatus } from '/@/renderer/features/search/api/use-user-source-status';
import {
    mergeUnifiedSearchSongs,
    type UnifiedSongRow,
} from '/@/renderer/features/search/utils/unified-search-merge';
import { openSettingsModal } from '/@/renderer/features/settings/utils/open-settings-modal';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { useCurrentServer, useOnlineSearchSettings } from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Spinner } from '/@/shared/components/spinner/spinner';
import {
    AlbumArtistListSort,
    AlbumListSort,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';
import { buildLocalCoverCacheUrl } from '/@/shared/utils/cover-cache-url';

const INITIAL_TRACK_PREVIEW = 10;

export const SearchContent = () => {
    const { t } = useTranslation();
    const [searchParams] = useSearchParams();
    const server = useCurrentServer();
    const onlineSearch = useOnlineSearchSettings();
    const bridge = getDesktopBridge();

    const query = (searchParams.get('query') || '').trim();
    const onlineAvailable =
        isDesktop() &&
        onlineSearch.enabled &&
        onlineSearch.platforms.length > 0 &&
        Boolean(bridge?.hostBridge?.streaming);

    const rawSource = (searchParams.get('source') ||
        searchParams.get('platform') ||
        'all') as UnifiedSearchSource;
    const source: UnifiedSearchSource = onlineAvailable ? rawSource : 'library';
    const musicOnly = searchParams.get('musicOnly') !== '0';

    const includeLibrary = Boolean(server?.id) && (source === 'all' || source === 'library');
    const includeOnline = onlineAvailable && source !== 'library';
    const activeOnlinePlatforms = useMemo<StreamingPlatform[]>(
        () => (source === 'all' || source === 'library' ? onlineSearch.platforms : [source]),
        [onlineSearch.platforms, source],
    );

    const [page, setPage] = useState(1);
    const [onlineItems, setOnlineItems] = useState<StreamingTrack[]>([]);
    const [showAllTracks, setShowAllTracks] = useState(false);

    useEffect(() => {
        setPage(1);
        setOnlineItems([]);
        setShowAllTracks(false);
    }, [query, source, musicOnly]);

    const librarySongsQuery = useQuery({
        enabled: Boolean(query && includeLibrary && server?.id),
        queryFn: ({ signal }) =>
            api.controller.getSongList({
                apiClientProps: { serverId: server.id, signal },
                query: {
                    limit: 30,
                    searchTerm: query,
                    sortBy: SongListSort.NAME,
                    sortOrder: SortOrder.ASC,
                    startIndex: 0,
                },
            }),
        queryKey: ['search', 'unified', 'songs', server?.id ?? '', query],
        staleTime: 1000 * 60 * 2,
    });

    const libraryAlbumsQuery = useQuery({
        enabled: Boolean(query && includeLibrary && server?.id),
        queryFn: ({ signal }) =>
            api.controller.getAlbumList({
                apiClientProps: { serverId: server.id, signal },
                query: {
                    limit: 18,
                    searchTerm: query,
                    sortBy: AlbumListSort.NAME,
                    sortOrder: SortOrder.ASC,
                    startIndex: 0,
                },
            }),
        queryKey: ['search', 'unified', 'albums', server?.id ?? '', query],
        staleTime: 1000 * 60 * 2,
    });

    const libraryArtistsQuery = useQuery({
        enabled: Boolean(query && includeLibrary && server?.id),
        queryFn: ({ signal }) =>
            api.controller.getAlbumArtistList({
                apiClientProps: { serverId: server.id, signal },
                query: {
                    limit: 18,
                    searchTerm: query,
                    sortBy: AlbumArtistListSort.NAME,
                    sortOrder: SortOrder.ASC,
                    startIndex: 0,
                },
            }),
        queryKey: ['search', 'unified', 'artists', server?.id ?? '', query],
        staleTime: 1000 * 60 * 2,
    });

    const userSource = useUserSourceStatus(Boolean(query && includeOnline && source !== 'bili'));

    const onlineQuery = useQuery({
        enabled: Boolean(query && includeOnline),
        queryFn: async () =>
            (await bridge?.hostBridge?.streaming?.search({
                limit: 20,
                musicOnly,
                page,
                platform: source === 'all' || source === 'library' ? 'all' : source,
                platforms: activeOnlinePlatforms,
                query,
            })) ?? { errors: [], hasMore: false, items: [], page },
        queryKey: [
            'streaming',
            'search',
            query,
            source,
            activeOnlinePlatforms.join(','),
            musicOnly,
            page,
        ],
        staleTime: 1000 * 60 * 2,
    });

    useEffect(() => {
        if (!onlineQuery.data) return;
        setOnlineItems((prev) => {
            if (page === 1) return onlineQuery.data.items;
            const seen = new Set(prev.map((x) => `${x.platform}:${x.id}`));
            return [
                ...prev,
                ...onlineQuery.data.items.filter((x) => !seen.has(`${x.platform}:${x.id}`)),
            ];
        });
    }, [onlineQuery.data, page]);

    const resolveCoverUrl = useCallback(
        (track: StreamingTrack) =>
            track.coverUrl
                ? buildLocalCoverCacheUrl(
                      track.coverUrl,
                      `stream:${track.platform}:${track.id}`,
                      bridge?.runtimeInfo,
                      'normal',
                  )
                : null,
        [bridge?.runtimeInfo],
    );

    const mergedTracks = useMemo<UnifiedSongRow[]>(
        () =>
            mergeUnifiedSearchSongs(
                includeLibrary ? (librarySongsQuery.data?.items ?? []) : [],
                includeOnline ? onlineItems : [],
                resolveCoverUrl,
                userSource.data,
            ),
        [
            includeLibrary,
            includeOnline,
            librarySongsQuery.data?.items,
            onlineItems,
            resolveCoverUrl,
            userSource.data,
        ],
    );

    const albums = includeLibrary ? (libraryAlbumsQuery.data?.items ?? []) : [];
    const artists = includeLibrary ? (libraryArtistsQuery.data?.items ?? []) : [];

    const hasAnyResults = mergedTracks.length > 0 || albums.length > 0 || artists.length > 0;
    const isInitialLoading =
        !hasAnyResults &&
        (librarySongsQuery.isFetching ||
            libraryAlbumsQuery.isFetching ||
            libraryArtistsQuery.isFetching ||
            onlineQuery.isFetching);

    const failedLabels = (onlineQuery.data?.errors ?? [])
        .map((e) => t(ONLINE_PLATFORM_LABELS[e.platform]))
        .join(', ');
    const hasUnplayableOnline =
        includeOnline &&
        !userSource.isLoading &&
        mergedTracks.some((row) => row._sourceKind === 'online' && !row._playableSong);

    const visibleTracks =
        showAllTracks || source !== 'all'
            ? mergedTracks
            : mergedTracks.slice(0, INITIAL_TRACK_PREVIEW);
    const canExpandTracks = source === 'all' && mergedTracks.length > INITIAL_TRACK_PREVIEW;

    return (
        <AnimatedPage>
            {!query ? (
                <div className={styles.emptyState}>
                    {t('setting.onlineSearch.emptyPrompt', {
                        defaultValue: 'Enter a keyword to search your library and online sources',
                    })}
                </div>
            ) : isInitialLoading ? (
                <Spinner container />
            ) : (
                <div className={styles.container}>
                    {hasUnplayableOnline && (
                        <div className={styles.warningBanner}>
                            <span>{t('setting.onlineSearch.sourceNeeded')}</span>{' '}
                            <button
                                className={styles.expandButton}
                                onClick={() =>
                                    openSettingsModal({
                                        sectionId: 'online-user-sources',
                                        tab: 'online',
                                    })
                                }
                                type="button"
                            >
                                {t('linkage.configureUserSource')}
                            </button>
                        </div>
                    )}
                    {failedLabels && (
                        <div className={styles.warningBanner}>
                            {t('setting.onlineSearch.partialFailure', { platforms: failedLabels })}
                        </div>
                    )}

                    {mergedTracks.length > 0 && (
                        <section className={styles.section} data-testid="search-section-tracks">
                            <div className={styles.sectionHeader}>
                                <div className={styles.sectionTitleGroup}>
                                    <h2 className={styles.sectionTitle}>
                                        {t('entity.track', { count: 2, defaultValue: 'Tracks' })}
                                    </h2>
                                    <span className={styles.sectionCount}>
                                        ({mergedTracks.length})
                                    </span>
                                </div>
                                {canExpandTracks && (
                                    <Button
                                        onClick={() => setShowAllTracks((prev) => !prev)}
                                        size="compact-xs"
                                        variant="subtle"
                                    >
                                        {showAllTracks
                                            ? t('action.viewLess', { defaultValue: 'Show less' })
                                            : t('action.viewMore', { defaultValue: 'View all' })}
                                    </Button>
                                )}
                            </div>
                            <div className={styles.trackList}>
                                {visibleTracks.map((row) => (
                                    <UnifiedTrackRow
                                        key={`${row._sourceKind}-${row.id}`}
                                        row={row}
                                    />
                                ))}
                            </div>
                            {includeOnline && onlineQuery.data?.hasMore && (
                                <Group className={styles.loadMoreRow} justify="center">
                                    <Button
                                        loading={onlineQuery.isFetching}
                                        onClick={() => {
                                            setShowAllTracks(true);
                                            setPage((p) => p + 1);
                                        }}
                                        size="compact-md"
                                        variant="default"
                                    >
                                        {t('setting.onlineSearch.loadMore')}
                                    </Button>
                                </Group>
                            )}
                        </section>
                    )}

                    <UnifiedAlbumsSection albums={albums} />
                    <UnifiedArtistsSection artists={artists} />

                    {!hasAnyResults && (
                        <div className={styles.emptyState}>
                            {onlineQuery.isError ||
                            librarySongsQuery.isError ||
                            libraryAlbumsQuery.isError ||
                            libraryArtistsQuery.isError
                                ? t('error.genericError')
                                : t('setting.onlineSearch.noResults', {
                                      defaultValue: 'No results found',
                                  })}
                        </div>
                    )}
                </div>
            )}
        </AnimatedPage>
    );
};
