import type { StreamingPlatform, StreamingTrack } from '/@/shared/backend/streaming';

import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import type { UnifiedSearchSource, UnifiedSearchTab } from './search-header';

import styles from './search-header.module.css';

import { api } from '/@/renderer/api';
import { buildPlayableSongControls } from '/@/renderer/components/item-list/helpers/play-row-from-list';
import { ONLINE_PLATFORM_LABELS } from '/@/renderer/components/item-list/item-table-list/columns/online-source-badge';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    isStreamingPlaylistPlatform,
    useLikedTrackIdSet,
} from '/@/renderer/features/playlists/api/online-playlists';
import {
    mergeUnifiedSearchSongs,
    type UnifiedSongRow,
} from '/@/renderer/features/search/utils/unified-search-merge';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { StaticItemList } from '/@/renderer/features/shared/components/static-item-list';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { useCurrentServer, useOnlineSearchSettings } from '/@/renderer/store';
import { Spinner } from '/@/shared/components/spinner/spinner';
import {
    AlbumArtistListSort,
    AlbumListSort,
    LibraryItem,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';
import { buildLocalCoverCacheUrl } from '/@/shared/utils/cover-cache-url';

const LOAD_MORE_THRESHOLD = 5;

const getUnifiedTrackRowId = (item: unknown) => {
    const row = item as UnifiedSongRow;
    return `${row._sourceKind}:${row.id}`;
};

export const SearchContent = () => {
    const { t } = useTranslation();
    const [searchParams] = useSearchParams();
    const server = useCurrentServer();
    const onlineSearch = useOnlineSearchSettings();
    const player = usePlayer();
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
    const supportsEntities = source === 'all' || source === 'library';
    const rawTab = searchParams.get('tab') as null | UnifiedSearchTab;
    const activeTab: UnifiedSearchTab =
        supportsEntities && (rawTab === 'albums' || rawTab === 'artists') ? rawTab : 'songs';
    const musicOnly = searchParams.get('musicOnly') !== '0';

    const includeLibrary = Boolean(server?.id) && supportsEntities;
    const includeOnline = onlineAvailable && source !== 'library';
    const activeOnlinePlatforms = useMemo<StreamingPlatform[]>(
        () => (source === 'all' || source === 'library' ? onlineSearch.platforms : [source]),
        [onlineSearch.platforms, source],
    );

    const [page, setPage] = useState(1);
    const [onlineItems, setOnlineItems] = useState<StreamingTrack[]>([]);

    useEffect(() => {
        setPage(1);
        setOnlineItems([]);
    }, [query, source, musicOnly]);

    const librarySongsQuery = useQuery({
        enabled: Boolean(query && includeLibrary && server?.id),
        queryFn: ({ signal }) =>
            api.controller.getSongList({
                apiClientProps: { serverId: server.id, signal },
                query: {
                    limit: 100,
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
        enabled: Boolean(query && includeLibrary && server?.id && activeTab === 'albums'),
        queryFn: ({ signal }) =>
            api.controller.getAlbumList({
                apiClientProps: { serverId: server.id, signal },
                query: {
                    limit: 100,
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
        enabled: Boolean(query && includeLibrary && server?.id && activeTab === 'artists'),
        queryFn: ({ signal }) =>
            api.controller.getAlbumArtistList({
                apiClientProps: { serverId: server.id, signal },
                query: {
                    limit: 100,
                    searchTerm: query,
                    sortBy: AlbumArtistListSort.NAME,
                    sortOrder: SortOrder.ASC,
                    startIndex: 0,
                },
            }),
        queryKey: ['search', 'unified', 'artists', server?.id ?? '', query],
        staleTime: 1000 * 60 * 2,
    });

    const onlineQuery = useQuery({
        enabled: Boolean(query && includeOnline && activeTab === 'songs'),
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

    const activePlaylistPlatforms = useMemo(
        () => activeOnlinePlatforms.filter(isStreamingPlaylistPlatform),
        [activeOnlinePlatforms],
    );
    const likedTrackKeys = useLikedTrackIdSet(activePlaylistPlatforms);

    const mergedTracks = useMemo<UnifiedSongRow[]>(
        () =>
            mergeUnifiedSearchSongs(
                includeLibrary ? (librarySongsQuery.data?.items ?? []) : [],
                includeOnline ? onlineItems : [],
                resolveCoverUrl,
            ).map((row) => {
                if (row._sourceKind !== 'online' || !row._onlineTrack) return row;
                const key = `${row._onlineTrack.platform}:${row._onlineTrack.id}`;
                return likedTrackKeys.has(key) ? { ...row, userFavorite: true } : row;
            }),
        [
            includeLibrary,
            includeOnline,
            librarySongsQuery.data?.items,
            likedTrackKeys,
            onlineItems,
            resolveCoverUrl,
        ],
    );

    const albums = includeLibrary ? (libraryAlbumsQuery.data?.items ?? []) : [];
    const artists = includeLibrary ? (libraryArtistsQuery.data?.items ?? []) : [];

    const songControls = useMemo(
        () => buildPlayableSongControls(player, mergedTracks),
        [mergedTracks, player],
    );

    const handleRangeChanged = useCallback(
        (range: { startIndex: number; stopIndex: number }) => {
            if (
                activeTab !== 'songs' ||
                !includeOnline ||
                !onlineQuery.data?.hasMore ||
                onlineQuery.isFetching
            ) {
                return;
            }
            if (range.stopIndex >= mergedTracks.length - LOAD_MORE_THRESHOLD) {
                setPage((prev) => prev + 1);
            }
        },
        [
            activeTab,
            includeOnline,
            mergedTracks.length,
            onlineQuery.data?.hasMore,
            onlineQuery.isFetching,
        ],
    );

    const activeItems =
        activeTab === 'songs' ? mergedTracks : activeTab === 'albums' ? albums : artists;
    const isInitialLoading =
        activeItems.length === 0 &&
        (activeTab === 'songs'
            ? librarySongsQuery.isFetching || onlineQuery.isFetching
            : activeTab === 'albums'
              ? libraryAlbumsQuery.isFetching
              : libraryArtistsQuery.isFetching);
    const hasError =
        activeTab === 'songs'
            ? onlineQuery.isError || librarySongsQuery.isError
            : activeTab === 'albums'
              ? libraryAlbumsQuery.isError
              : libraryArtistsQuery.isError;

    const failedLabels =
        activeTab === 'songs'
            ? (onlineQuery.data?.errors ?? [])
                  .map((e) => t(ONLINE_PLATFORM_LABELS[e.platform]))
                  .join(', ')
            : '';

    return (
        <AnimatedPage>
            <div className={styles.contentRoot}>
                {!query ? (
                    <div className={styles.emptyState}>
                        {t('setting.onlineSearch.emptyPrompt', {
                            defaultValue:
                                'Enter a keyword to search your library and online sources',
                        })}
                    </div>
                ) : isInitialLoading ? (
                    <Spinner container />
                ) : (
                    <>
                        {failedLabels && (
                            <div className={styles.warningBanner}>
                                {t('setting.onlineSearch.partialFailure', {
                                    platforms: failedLabels,
                                })}
                            </div>
                        )}
                        {activeItems.length === 0 ? (
                            <div className={styles.emptyState}>
                                {hasError
                                    ? t('error.genericError')
                                    : t('setting.onlineSearch.noResults', {
                                          defaultValue: 'No results found',
                                      })}
                            </div>
                        ) : (
                            <div
                                className={styles.listSlot}
                                data-testid={`search-tab-${activeTab}`}
                            >
                                {activeTab === 'songs' && (
                                    <StaticItemList
                                        data={mergedTracks}
                                        getRowId={getUnifiedTrackRowId}
                                        itemType={LibraryItem.SONG}
                                        listKey={ItemListKey.SEARCH_SONG}
                                        onRangeChanged={handleRangeChanged}
                                        overrideControls={songControls}
                                    />
                                )}
                                {activeTab === 'albums' && (
                                    <StaticItemList
                                        data={albums}
                                        enableExpansion
                                        itemType={LibraryItem.ALBUM}
                                        listKey={ItemListKey.ALBUM}
                                    />
                                )}
                                {activeTab === 'artists' && (
                                    <StaticItemList
                                        data={artists}
                                        itemType={LibraryItem.ALBUM_ARTIST}
                                        listKey={ItemListKey.ALBUM_ARTIST}
                                    />
                                )}
                            </div>
                        )}
                    </>
                )}
            </div>
        </AnimatedPage>
    );
};
