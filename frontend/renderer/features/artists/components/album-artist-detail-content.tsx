import type { OnlineArtistDetailBundle } from '/@/renderer/features/artists/api/online-streaming-queries';

import {
    useQuery,
    useQueryClient,
    UseQueryResult,
    UseSuspenseQueryResult,
} from '@tanstack/react-query';
import { motion } from 'motion/react';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createSearchParams, generatePath, Link, useParams } from 'react-router';

import styles from './album-artist-detail-content.module.css';
import { ArtistSongSection } from './artist-song-section';

import { queryKeys } from '/@/renderer/api/query-keys';
import { DataRow, MemoizedItemCard } from '/@/renderer/components/item-card/item-card';
import { useDefaultItemListControls } from '/@/renderer/components/item-list/helpers/item-list-controls';
import { useGridRows } from '/@/renderer/components/item-list/helpers/use-grid-rows';
import { ItemControls } from '/@/renderer/components/item-list/types';
import { DetailGenres, DetailLinks } from '/@/renderer/features/albums/components/detail-metadata';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import {
    getMusicStreamingPlatforms,
    isOnlineAlbumId,
    isOnlineArtistId,
    mergeRelatedArtists,
    mergeSongs,
    parseOnlineAlbumId,
} from '/@/renderer/features/artists/api/merge-streaming';
import { relatedArtists } from '/@/renderer/features/artists/api/related-artists';
import { useArtistTopSongs } from '/@/renderer/features/artists/api/use-artist-top-songs';
import { AlbumArtistGridCarousel } from '/@/renderer/features/artists/components/album-artist-grid-carousel';
import { useEnrichedArtist } from '/@/renderer/features/metadata-enrichment/use-metadata-enrichment';
import { useIsPlayerFetching, usePlayer } from '/@/renderer/features/player/context/player-context';
import { PlayActions } from '/@/renderer/features/shared/components/item-row-play-controls';
import { LiquidReveal } from '/@/renderer/features/shared/components/liquid-reveal';
import {
    CLIENT_SIDE_ALBUM_FILTERS,
    CLIENT_SIDE_SONG_FILTERS,
    ListSortByDropdownControlled,
} from '/@/renderer/features/shared/components/list-sort-by-dropdown';
import { ListSortOrderToggleButtonControlled } from '/@/renderer/features/shared/components/list-sort-order-toggle-button';
import { searchLibraryItems } from '/@/renderer/features/shared/utils';
import { buildArtistExternalLinks } from '/@/renderer/features/shared/utils/external-link-urls';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { useContainerQuery } from '/@/renderer/hooks';
import { useHotkeys } from '/@/renderer/hooks/use-hotkeys';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { AppRoute } from '/@/renderer/router/routes';
import {
    ArtistItem,
    useAppStore,
    useCurrentServer,
    useCurrentServerId,
    useShowFavorites,
    useShowRatings,
} from '/@/renderer/store';
import {
    useArtistItems,
    useArtistRadioCount,
    useExternalLinks,
    useLastfmApiKey,
    useOnlineSearchSettings,
    useSettingsStore,
} from '/@/renderer/store/settings.store';
import { sanitize } from '/@/renderer/utils/sanitize';
import { sortAlbumList } from '/@/shared/api/utils';
import { SongAnchorHint } from '/@/shared/backend/streaming';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Badge } from '/@/shared/components/badge/badge';
import { Button } from '/@/shared/components/button/button';
import { DropdownMenu } from '/@/shared/components/dropdown-menu/dropdown-menu';
import { Grid } from '/@/shared/components/grid/grid';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Skeleton } from '/@/shared/components/skeleton/skeleton';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Spoiler } from '/@/shared/components/spoiler/spoiler';
import { Stack } from '/@/shared/components/stack/stack';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { TextTitle } from '/@/shared/components/text-title/text-title';
import { Text } from '/@/shared/components/text/text';
import { useDebouncedValue } from '/@/shared/hooks/use-debounced-value';
import { useLocalStorage } from '/@/shared/hooks/use-local-storage';
import {
    Album,
    AlbumArtist,
    AlbumArtistDetailResponse,
    AlbumListResponse,
    AlbumListSort,
    LibraryItem,
    ServerType,
    Song,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';
import { ItemListKey, Play } from '/@/shared/types/types';
interface AlbumArtistActionButtonsProps {
    artistDiscographyLink: string;
    artistSongsLink: string;
    onArtistRadio?: () => void;
}

const AlbumArtistActionButtons = ({
    artistDiscographyLink,
    artistSongsLink,
    onArtistRadio,
}: AlbumArtistActionButtonsProps) => {
    const { t } = useTranslation();
    const isPlayerFetching = useIsPlayerFetching();

    return (
        <div className={styles.artistActionBar}>
            <Button
                className={styles.artistActionButton}
                component={Link}
                size="compact-md"
                to={artistDiscographyLink}
                variant="subtle"
            >
                {String(t('page.albumArtistDetail.viewDiscography')).toUpperCase()}
            </Button>
            <span aria-hidden="true" className={styles.artistActionDivider} />
            <Button
                className={styles.artistActionButton}
                component={Link}
                size="compact-md"
                to={artistSongsLink}
                variant="subtle"
            >
                {String(t('page.albumArtistDetail.viewAllTracks')).toUpperCase()}
            </Button>
            {onArtistRadio && (
                <>
                    <span aria-hidden="true" className={styles.artistActionDivider} />
                    <Button
                        className={styles.artistActionButton}
                        disabled={isPlayerFetching}
                        leftSection={
                            isPlayerFetching ? (
                                <Spinner color="white" size={16} />
                            ) : (
                                <Icon icon="radio" size="lg" />
                            )
                        }
                        onClick={onArtistRadio}
                        size="compact-md"
                        variant="subtle"
                    >
                        {String(t('player.artistRadio')).toUpperCase()}
                    </Button>
                </>
            )}
        </div>
    );
};

interface AlbumArtistMetadataBiographyProps {
    artistName?: string;
    enrichedBio?: null | string;
    isOnline?: boolean;
    order?: number;
    primaryBio?: null | string;
    routeId: string;
}

const AlbumArtistMetadataBiography = ({
    artistName,
    enrichedBio,
    isOnline = false,
    order,
    primaryBio,
    routeId,
}: AlbumArtistMetadataBiographyProps) => {
    const { t } = useTranslation();
    const server = useCurrentServer();

    const artistInfoQuery = useQuery({
        ...artistsQueries.albumArtistInfo({
            query: { id: routeId, limit: 10 },
            serverId: server?.id,
        }),
        enabled: !isOnline && Boolean(server?.id && routeId && server.type !== ServerType.LOCAL),
    });

    const detailQuery = useQuery({
        ...artistsQueries.albumArtistDetail({
            query: { id: routeId },
            serverId: server?.id,
        }),
        enabled: !isOnline && Boolean(server?.id && routeId),
    });

    // Priority: 1) primary detail bio, 2) enabled streaming platform bio, 3) server artistInfo bio
    const biography =
        primaryBio ||
        detailQuery.data?.biography ||
        enrichedBio ||
        (isOnline ? null : artistInfoQuery.data?.biography);
    const isLoading =
        !isOnline && !biography && (artistInfoQuery.isLoading || detailQuery.isLoading);

    const sanitizedBiography = biography ? sanitize(biography) : '';

    if (isLoading) {
        return (
            <Grid.Col order={order} span={12}>
                <section className={styles.biographySection}>
                    <TextTitle className={styles.biographyTitle} fw={700} order={3}>
                        {t('page.albumArtistDetail.about', {
                            artist: artistName,
                        })}
                    </TextTitle>
                    <Stack gap="xs">
                        <Skeleton enableAnimation height="1rem" width="100%" />
                        <Skeleton enableAnimation height="1rem" width="98%" />
                        <Skeleton enableAnimation height="1rem" width="60%" />
                    </Stack>
                </section>
            </Grid.Col>
        );
    }

    if (!biography) {
        return null;
    }

    return (
        <Grid.Col order={order} span={12}>
            <LiquidReveal revealKey={`bio-${artistName}`} show={Boolean(biography)}>
                <section className={styles.biographySection}>
                    <TextTitle className={styles.biographyTitle} fw={700} order={3}>
                        {t('page.albumArtistDetail.about', {
                            artist: artistName,
                        })}
                    </TextTitle>
                    <Spoiler>
                        <Text
                            className={styles.biographyBody}
                            dangerouslySetInnerHTML={{ __html: sanitizedBiography }}
                        />
                    </Spoiler>
                </section>
            </LiquidReveal>
        </Grid.Col>
    );
};

interface AlbumArtistMetadataTopSongsProps {
    artist: string;
    onlineSongs?: Song[];
    order?: number;
    routeId: string;
}

const AlbumArtistMetadataTopSongs = ({
    artist,
    onlineSongs,
    order,
    routeId,
}: AlbumArtistMetadataTopSongsProps) => {
    const { t } = useTranslation();
    const { canSwitch, loading, setPreference, songs, source } = useArtistTopSongs(
        routeId,
        artist,
        onlineSongs,
    );

    return (
        <ArtistSongSection
            loading={loading}
            order={order}
            route={AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_TOP_SONGS}
            routeId={routeId}
            songs={songs}
            title={t('page.albumArtistDetail.topSongs')}
            visible={loading || songs.length > 0}
        >
            {canSwitch && (
                <SegmentedControl
                    data={[
                        {
                            label: t('page.albumArtistDetail.topSongsCommunity'),
                            value: 'community',
                        },
                        {
                            label: t('page.albumArtistDetail.topSongsPersonal'),
                            value: 'personal',
                        },
                    ]}
                    onChange={(value) => setPreference(value as 'community' | 'personal')}
                    size="xs"
                    value={source}
                />
            )}
        </ArtistSongSection>
    );
};

interface AlbumArtistMetadataFavoriteSongsProps {
    isOnline?: boolean;
    order?: number;
    routeId: string;
}

const AlbumArtistMetadataFavoriteSongs = ({
    isOnline = false,
    order,
    routeId,
}: AlbumArtistMetadataFavoriteSongsProps) => {
    if (isOnline || isOnlineArtistId(routeId)) {
        return null;
    }

    return <LocalAlbumArtistMetadataFavoriteSongs order={order} routeId={routeId} />;
};

const LocalAlbumArtistMetadataFavoriteSongs = ({
    order,
    routeId,
}: Omit<AlbumArtistMetadataFavoriteSongsProps, 'isOnline'>) => {
    const { t } = useTranslation();
    const [favoriteSongsQueryType, setFavoriteSongsQueryType] = useLocalStorage<
        'favorite' | 'rating'
    >({
        defaultValue: 'favorite',
        key: 'album-artist-favorite-songs-query-type',
    });
    const albumArtistDetailFavoriteSongsSort = useAppStore(
        (state) => state.albumArtistDetailFavoriteSongsSort,
    );
    const setAlbumArtistDetailFavoriteSongsSort = useAppStore(
        (state) => state.actions.setAlbumArtistDetailFavoriteSongsSort,
    );
    const sortBy = albumArtistDetailFavoriteSongsSort.sortBy;
    const sortOrder = albumArtistDetailFavoriteSongsSort.sortOrder;
    const serverId = useCurrentServerId();
    const server = useCurrentServer();
    const showRatings = useShowRatings();
    const showFavorites = useShowFavorites();
    const canShowRatings = showRatings && server?.type !== ServerType.JELLYFIN;
    const showFavoriteAndRatingSegmentControl = showFavorites && canShowRatings;

    let favoriteSongsQueryTypeFilter = favoriteSongsQueryType;
    if (canShowRatings && !showFavorites) {
        favoriteSongsQueryTypeFilter = 'rating';
    } else if (!canShowRatings && showFavorites) {
        favoriteSongsQueryTypeFilter = 'favorite';
    }

    const favoritesQuery = useQuery({
        ...artistsQueries.favoriteSongs({
            query: {
                artistId: routeId,
                type: 'favorite',
            },
            serverId: serverId,
        }),
        enabled: showFavorites,
    });

    const ratingsQuery = useQuery({
        ...artistsQueries.favoriteSongs({
            query: {
                artistId: routeId,
                type: 'rating',
            },
            serverId: serverId,
        }),
        enabled: canShowRatings,
    });

    const activeSongsQuery =
        favoriteSongsQueryTypeFilter === 'rating' ? ratingsQuery : favoritesQuery;

    const isChecking =
        (showFavorites && favoritesQuery.isLoading) || (canShowRatings && ratingsQuery.isLoading);
    const isLoading =
        activeSongsQuery.isLoading || (!activeSongsQuery.data && !activeSongsQuery.isError);
    const hasAnyFavoriteSongs =
        (favoritesQuery.data?.items?.length ?? 0) > 0 ||
        (ratingsQuery.data?.items?.length ?? 0) > 0;

    return (
        <ArtistSongSection
            loading={isLoading}
            order={order}
            route={AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_FAVORITE_SONGS}
            routeId={routeId}
            songs={activeSongsQuery.data?.items}
            sort={albumArtistDetailFavoriteSongsSort}
            title={t('page.albumArtistDetail.favoriteSongs')}
            visible={isChecking || hasAnyFavoriteSongs}
        >
            {showFavoriteAndRatingSegmentControl && (
                <SegmentedControl
                    data={[
                        {
                            label: t('common.favorite'),
                            value: 'favorite',
                        },
                        {
                            label: t('common.rating'),
                            value: 'rating',
                        },
                    ]}
                    onChange={(value) => setFavoriteSongsQueryType(value as 'favorite' | 'rating')}
                    size="xs"
                    value={favoriteSongsQueryType}
                />
            )}
            <ListSortByDropdownControlled
                filters={CLIENT_SIDE_SONG_FILTERS}
                itemType={LibraryItem.SONG}
                setSortBy={(value) =>
                    setAlbumArtistDetailFavoriteSongsSort(value as SongListSort, sortOrder)
                }
                sortBy={sortBy}
            />
            <ListSortOrderToggleButtonControlled
                setSortOrder={(value) =>
                    setAlbumArtistDetailFavoriteSongsSort(sortBy, value as SortOrder)
                }
                sortOrder={sortOrder}
            />
        </ArtistSongSection>
    );
};

interface AlbumArtistMetadataSimilarArtistsProps {
    albums?: Album[];
    artistName?: string;
    isOnline?: boolean;
    onlineRelatedArtists?: AlbumArtist[];
    onlineRelatedLoading?: boolean;
    order?: number;
    routeId: string;
}

const AlbumArtistMetadataSimilarArtists = ({
    albums,
    artistName,
    isOnline = false,
    onlineRelatedArtists,
    onlineRelatedLoading = false,
    order,
    routeId,
}: AlbumArtistMetadataSimilarArtistsProps) => {
    const { t } = useTranslation();
    const server = useCurrentServer();
    const serverId = useCurrentServerId();
    const onlineSearch = useOnlineSearchSettings();
    const lastfmApiKey = useLastfmApiKey();
    const streaming = getDesktopBridge()?.hostBridge?.streaming;
    const allowOnlineMixing = isOnline || onlineSearch.mixIntoLibrary !== false;
    const platforms = useMemo(
        () =>
            getMusicStreamingPlatforms(
                onlineSearch.platforms,
                onlineSearch.enabled && allowOnlineMixing,
            ),
        [allowOnlineMixing, onlineSearch.enabled, onlineSearch.platforms],
    );

    const artistInfoQuery = useQuery({
        ...artistsQueries.albumArtistInfo({
            query: { id: routeId, limit: 10 },
            serverId: server?.id,
        }),
        enabled: !isOnline && Boolean(server?.id && routeId),
    });

    const hasProvidedOnlineRelated = onlineRelatedArtists !== undefined;
    const onlineSimilarQuery = useQuery({
        enabled: Boolean(
            !hasProvidedOnlineRelated &&
            allowOnlineMixing &&
            streaming &&
            artistName?.trim() &&
            (platforms.length > 0 || Boolean(lastfmApiKey)),
        ),
        gcTime: 1000 * 60 * 10,
        queryFn: () =>
            streaming!.relatedArtists({
                lastfmApiKey: lastfmApiKey || undefined,
                limit: 12,
                name: artistName!.trim(),
                platforms,
            }),
        queryKey: [
            'streaming',
            'relatedArtists',
            (artistName ?? '').trim().toLowerCase(),
            platforms.join(','),
            Boolean(lastfmApiKey),
        ],
        retry: false,
        staleTime: 1000 * 60 * 5,
    });

    const recommendations = artistInfoQuery.data?.similarArtists;
    const similarArtists = useMemo(() => {
        if (isOnline && onlineRelatedArtists) {
            return onlineRelatedArtists;
        }
        const local = isOnline ? [] : relatedArtists(routeId, recommendations, albums);
        return mergeRelatedArtists(
            local,
            onlineSimilarQuery.data?.items ?? [],
            serverId || '',
            (server?.type as ServerType) || ServerType.JELLYFIN,
            artistName,
            16,
        );
    }, [
        albums,
        artistName,
        isOnline,
        onlineRelatedArtists,
        onlineSimilarQuery.data?.items,
        recommendations,
        routeId,
        server?.type,
        serverId,
    ]);

    const carouselTitle = useMemo(
        () => (
            <div className={styles.similarArtistsTitle}>
                <TextTitle fw={700} order={3}>
                    {t('page.albumArtistDetail.relatedArtists')}
                </TextTitle>
                <div className={styles.albumSectionDividerContainer}>
                    <div className={styles.albumSectionDivider} />
                </div>
            </div>
        ),
        [t],
    );

    const isLoading =
        similarArtists.length === 0 &&
        ((!isOnline && artistInfoQuery.isLoading) ||
            onlineRelatedLoading ||
            onlineSimilarQuery.isLoading);

    if (!isLoading && similarArtists.length === 0) {
        return null;
    }

    return (
        <Grid.Col order={order} span={12}>
            <AlbumArtistGridCarousel
                data={similarArtists}
                excludeIds={[routeId]}
                isLoading={isLoading}
                rowCount={1}
                title={carouselTitle}
            />
        </Grid.Col>
    );
};

interface AlbumArtistDetailContentProps {
    albumsQuery: UseQueryResult<AlbumListResponse, Error>;
    detailQuery: UseSuspenseQueryResult<AlbumArtistDetailResponse, Error>;
    isOnline?: boolean;
    onlineBundle?: OnlineArtistDetailBundle & { isFetching?: boolean };
    sampleSongs?: SongAnchorHint[];
    sampleSongsReady?: boolean;
}

export const AlbumArtistDetailContent = ({
    albumsQuery,
    detailQuery,
    isOnline: isOnlineProp,
    onlineBundle,
    sampleSongs,
    sampleSongsReady = true,
}: AlbumArtistDetailContentProps) => {
    const artistItems = useArtistItems();
    const artistRadioCount = useArtistRadioCount();
    const externalLinkFlags = useExternalLinks();
    const enrichedArtist = useEnrichedArtist(
        detailQuery.data,
        false,
        sampleSongs,
        sampleSongsReady,
    );
    const { albumArtistId, artistId } = useParams() as {
        albumArtistId?: string;
        artistId?: string;
    };
    const routeId = (artistId || albumArtistId) as string;
    const isOnline = isOnlineProp ?? isOnlineArtistId(routeId);
    const server = useCurrentServer();
    const serverId = server?.id;
    const { addToQueueByData } = usePlayer();
    const queryClient = useQueryClient();

    const [enabledItem, itemOrder] = useMemo(() => {
        const enabled: { [key in ArtistItem]?: boolean } = {};
        const order: { [key in ArtistItem]?: number } = {};

        for (const [idx, item] of artistItems.entries()) {
            enabled[item.id] = !item.disabled;
            order[item.id] = idx + 1;
        }

        return [enabled, order];
    }, [artistItems]);

    const artistDiscographyLink = useMemo(
        () =>
            `${generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_DISCOGRAPHY, {
                albumArtistId: routeId,
            })}?${createSearchParams({
                artistId: routeId,
                artistName: detailQuery.data?.name || '',
            })}`,
        [routeId, detailQuery.data?.name],
    );

    const artistSongsLink = useMemo(
        () =>
            `${generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_SONGS, {
                albumArtistId: routeId,
            })}?${createSearchParams({
                artistId: routeId,
                artistName: detailQuery.data?.name || '',
            })}`,
        [routeId, detailQuery.data?.name],
    );

    const mbzId = detailQuery.data?.mbz || enrichedArtist.data?.mbzId;
    const mergedPlatformIds = useMemo(
        () => ({
            ...enrichedArtist.data?.platformIds,
            ...onlineBundle?.platformIds,
        }),
        [enrichedArtist.data?.platformIds, onlineBundle?.platformIds],
    );

    const handleArtistRadio = useCallback(async () => {
        if (!routeId) return;

        if (isOnline) {
            const songs = onlineBundle?.topSongs ?? [];
            if (songs.length > 0) {
                addToQueueByData(songs, Play.SHUFFLE);
            }
            return;
        }

        if (!serverId) return;

        try {
            const artistRadioSongs = await queryClient.fetchQuery({
                ...songsQueries.artistRadio({
                    query: {
                        artistId: routeId,
                        count: artistRadioCount,
                    },
                    serverId,
                }),
                queryKey: queryKeys.player.fetch({ artistId: routeId }),
            });
            if (artistRadioSongs && artistRadioSongs.length > 0) {
                addToQueueByData(artistRadioSongs, Play.NOW);
            }
        } catch (error) {
            console.error('Failed to load artist radio:', error);
        }
    }, [
        addToQueueByData,
        artistRadioCount,
        isOnline,
        onlineBundle?.topSongs,
        queryClient,
        routeId,
        serverId,
    ]);

    return (
        <div className={styles.contentContainer}>
            <div className={styles.detailContainer}>
                <AlbumArtistActionButtons
                    artistDiscographyLink={artistDiscographyLink}
                    artistSongsLink={artistSongsLink}
                    onArtistRadio={
                        isOnline && !onlineBundle?.topSongs?.length ? undefined : handleArtistRadio
                    }
                />
                <Grid gap="2xl">
                    <DetailGenres
                        fallback={enrichedArtist.data?.genres}
                        genres={detailQuery.data?.genres}
                        order={0}
                        styles={styles}
                    />
                    {externalLinkFlags.externalLinks && (
                        <DetailLinks
                            links={buildArtistExternalLinks(externalLinkFlags, {
                                artistName: detailQuery.data?.name,
                                mbzId,
                                platformIds: mergedPlatformIds,
                            })}
                            order={0.5}
                            styles={styles}
                        />
                    )}
                    {enabledItem.biography && (
                        <AlbumArtistMetadataBiography
                            artistName={detailQuery.data?.name}
                            enrichedBio={enrichedArtist.data?.description}
                            isOnline={isOnline}
                            order={itemOrder.biography}
                            primaryBio={detailQuery.data?.biography}
                            routeId={routeId}
                        />
                    )}
                    <ArtistAlbums
                        albumsQuery={albumsQuery}
                        artistName={detailQuery.data?.name}
                        isOnline={isOnline}
                        order={itemOrder.recentAlbums}
                    />
                    {enabledItem.similarArtists && (
                        <AlbumArtistMetadataSimilarArtists
                            albums={albumsQuery.data?.items}
                            artistName={detailQuery.data?.name}
                            isOnline={isOnline}
                            onlineRelatedArtists={
                                isOnline ? onlineBundle?.relatedArtists : undefined
                            }
                            onlineRelatedLoading={
                                isOnline ? Boolean(onlineBundle?.isFetching) : false
                            }
                            order={itemOrder.similarArtists}
                            routeId={routeId}
                        />
                    )}
                    {enabledItem.topSongs && (
                        <AlbumArtistMetadataTopSongs
                            artist={detailQuery.data?.name ?? ''}
                            onlineSongs={isOnline ? onlineBundle?.topSongs : undefined}
                            order={itemOrder.topSongs}
                            routeId={routeId}
                        />
                    )}
                    {!isOnline && enabledItem.favoriteSongs && (
                        <AlbumArtistMetadataFavoriteSongs
                            isOnline={isOnline}
                            order={itemOrder.favoriteSongs}
                            routeId={routeId}
                        />
                    )}
                </Grid>
            </div>
        </div>
    );
};

interface AlbumSectionProps {
    albums: Album[];
    controls: ItemControls;
    enableExpansion?: boolean;
    itemsPerRow: number;
    releaseType: string;
    rows: DataRow[] | undefined;
    title: React.ReactNode | string;
}

const MAX_SECTION_CARDS = 100;

const getItemsPerRow = (cq: ReturnType<typeof useContainerQuery>) => {
    // Match grid carousel breakpoints: is3xl: 8, is2xl: 7, isXl: 6, isLg: 5, isMd: 4, isSm: 3, default: 2
    if (cq.is3xl) return 8;
    if (cq.is2xl) return 7;
    if (cq.isXl) return 6;
    if (cq.isLg) return 5;
    if (cq.isMd) return 4;
    if (cq.isSm) return 3;
    if (cq.isXs) return 2;
    return 2;
};

const AlbumSection = memo(function AlbumSection({
    albums,
    controls,
    enableExpansion,
    itemsPerRow,
    releaseType,
    rows,
    title,
}: AlbumSectionProps) {
    const { t } = useTranslation();
    const albumCount = albums.length;
    const [showAll, setShowAll] = useState(false);
    const player = usePlayer();
    const serverId = useCurrentServerId();

    const displayedAlbums = showAll ? albums : albums.slice(0, MAX_SECTION_CARDS);
    const hasMoreAlbums = albums.length > MAX_SECTION_CARDS;

    const handlePlay = useCallback(
        (playType: Play) => {
            if (albums.length === 0) return;

            const hasOnline = albums.some(
                (album) => isOnlineAlbumId(album.id) || album._serverId?.startsWith('online:'),
            );
            if (hasOnline) {
                const streaming = getDesktopBridge()?.hostBridge?.streaming;
                const firstAlbum = albums[0];
                const parsed = parseOnlineAlbumId(firstAlbum.id);
                if (!streaming || !parsed?.albumId) return;
                const onlineSearch = useSettingsStore.getState?.()?.onlineSearch;
                const platforms = getMusicStreamingPlatforms(
                    onlineSearch?.platforms,
                    onlineSearch?.enabled,
                );
                void streaming
                    .albumDetail({
                        albumId: parsed.albumId,
                        artist:
                            firstAlbum.albumArtists?.[0]?.name ||
                            firstAlbum.albumArtistName ||
                            undefined,
                        name: firstAlbum.name || undefined,
                        platform: parsed.platform,
                        platforms,
                    })
                    .then((res) => {
                        const songs = mergeSongs([], res.songs ?? [], undefined);
                        if (songs.length > 0) {
                            player.addToQueueByData(songs, playType);
                        }
                    })
                    .catch((error) => {
                        console.error('Failed to play online artist albums:', error);
                    });
                return;
            }

            const albumIds = albums.map((album) => album.id);
            player.addToQueueByFetch(serverId, albumIds, LibraryItem.ALBUM, playType);
        },
        [albums, player, serverId],
    );

    const DisplayedAlbumsMemo = useMemo(() => {
        return displayedAlbums.map((album) => {
            const isOnlineAlbum =
                isOnlineAlbumId(album.id) || Boolean(album._serverId?.startsWith('online:'));
            return (
                <motion.div
                    className={styles.albumGridItem}
                    key={album.id}
                    layoutId={`${releaseType}-${album.id}`}
                >
                    <MemoizedItemCard
                        controls={controls}
                        data={album}
                        enableDrag={!isOnlineAlbum}
                        enableExpansion={enableExpansion ?? true}
                        itemType={LibraryItem.ALBUM}
                        rows={rows}
                        type="poster"
                        withControls
                    />
                </motion.div>
            );
        });
    }, [controls, displayedAlbums, enableExpansion, releaseType, rows]);

    return (
        <Stack gap="md">
            <div className={styles.albumSectionTitle}>
                <Group gap="md">
                    <TextTitle fw={700} order={3}>
                        {title}
                    </TextTitle>
                    <Badge variant="default">{albumCount}</Badge>
                </Group>
                <div className={styles.albumSectionDividerContainer}>
                    <div className={styles.albumSectionDivider} />
                    {albumCount > 0 && <PlayActions onPlay={handlePlay} />}
                </div>
            </div>
            <div
                className={styles.albumGrid}
                style={
                    {
                        '--items-per-row': itemsPerRow,
                    } as React.CSSProperties
                }
            >
                {DisplayedAlbumsMemo}
            </div>
            {hasMoreAlbums && !showAll && (
                <Group justify="center" w="100%">
                    <Button onClick={() => setShowAll(true)} variant="subtle">
                        {t('action.viewMore')}
                    </Button>
                </Group>
            )}
        </Stack>
    );
});

import { useArtistAlbumsGrouped } from '/@/renderer/features/artists/hooks/use-artist-albums-grouped';

interface ArtistAlbumsProps {
    albumsQuery: UseQueryResult<AlbumListResponse, Error>;
    artistName?: string;
    isOnline?: boolean;
    order?: number;
}

const ArtistAlbums = ({ albumsQuery, artistName, order }: ArtistAlbumsProps) => {
    const { t } = useTranslation();
    const [searchTerm, setSearchTerm] = useState('');
    const [debouncedSearchTerm] = useDebouncedValue(searchTerm, 300);
    const albumArtistDetailSort = useAppStore((state) => state.albumArtistDetailSort);
    const setAlbumArtistDetailSort = useAppStore((state) => state.actions.setAlbumArtistDetailSort);
    const sortBy = albumArtistDetailSort.sortBy;
    const sortOrder = albumArtistDetailSort.sortOrder;

    const { albumArtistId, artistId } = useParams() as {
        albumArtistId?: string;
        artistId?: string;
    };
    const routeId = (artistId || albumArtistId) as string;

    const rows = useGridRows(LibraryItem.ALBUM, ItemListKey.ALBUM);

    const filteredAndSortedAlbums = useMemo(() => {
        const albums = albumsQuery.data?.items || [];
        const searched = searchLibraryItems(albums, debouncedSearchTerm, LibraryItem.ALBUM);
        return sortAlbumList(searched, sortBy, sortOrder);
    }, [albumsQuery.data?.items, debouncedSearchTerm, sortBy, sortOrder]);

    const controls = useDefaultItemListControls();

    const { releaseTypeEntries } = useArtistAlbumsGrouped(
        filteredAndSortedAlbums,
        routeId,
        artistName,
    );

    const cq = useContainerQuery({
        '2xl': 1280,
        '3xl': 1440,
        lg: 960,
        md: 720,
        sm: 520,
        xl: 1152,
        xs: 360,
    });

    const binding = useSettingsStore((state) => state.hotkeys.bindings.localSearch);
    const searchInputRef = useRef<HTMLInputElement>(null);

    useHotkeys([
        [
            binding.hotkey,
            () => {
                searchInputRef.current?.focus();
            },
        ],
    ]);

    const itemsPerRow = getItemsPerRow(cq);

    const ReleaseTypeEntriesMemo = useMemo(() => {
        return releaseTypeEntries.map(({ albums, displayName, releaseType }) => (
            <AlbumSection
                albums={albums}
                controls={controls}
                enableExpansion
                itemsPerRow={itemsPerRow}
                key={releaseType}
                releaseType={releaseType}
                rows={rows}
                title={displayName}
            />
        ));
    }, [releaseTypeEntries, itemsPerRow, controls, rows]);

    return (
        <Grid.Col order={order} span={12}>
            <Stack gap="md">
                <Group gap="sm" w="100%">
                    <TextInput
                        flex={1}
                        leftSection={<Icon icon="search" />}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder={t('common.search')}
                        radius="xl"
                        ref={searchInputRef}
                        rightSection={
                            searchTerm ? (
                                <ActionIcon
                                    icon="x"
                                    onClick={() => setSearchTerm('')}
                                    size="sm"
                                    variant="transparent"
                                />
                            ) : null
                        }
                        styles={{
                            input: {
                                background: 'transparent',
                                border: '1px solid rgba(255, 255, 255, 0.05)',
                            },
                        }}
                        value={searchTerm}
                    />
                    <ListSortByDropdownControlled
                        filters={CLIENT_SIDE_ALBUM_FILTERS}
                        itemType={LibraryItem.ALBUM}
                        setSortBy={(value) =>
                            setAlbumArtistDetailSort(value as AlbumListSort, sortOrder)
                        }
                        sortBy={sortBy}
                    />
                    <ListSortOrderToggleButtonControlled
                        setSortOrder={(value) =>
                            setAlbumArtistDetailSort(sortBy, value as SortOrder)
                        }
                        sortOrder={sortOrder}
                    />
                    <GroupingTypeSelector />
                </Group>
                {albumsQuery.isPending ? (
                    <Spinner container />
                ) : (
                    releaseTypeEntries.length > 0 && (
                        <div className={styles.albumSectionContainer} ref={cq.ref}>
                            {cq.isCalculated && <>{ReleaseTypeEntriesMemo}</>}
                        </div>
                    )
                )}
            </Stack>
        </Grid.Col>
    );
};

function GroupingTypeSelector() {
    const { t } = useTranslation();
    const groupingType = useAppStore((state) => state.albumArtistDetailSort.groupingType);
    const setAlbumArtistDetailGroupingType = useAppStore(
        (state) => state.actions.setAlbumArtistDetailGroupingType,
    );

    return (
        <DropdownMenu>
            <DropdownMenu.Target>
                <ActionIcon icon="settings" variant="subtle" />
            </DropdownMenu.Target>
            <DropdownMenu.Dropdown>
                <DropdownMenu.Item
                    isSelected={groupingType === 'all'}
                    onClick={() => setAlbumArtistDetailGroupingType('all')}
                >
                    {t('page.albumArtistDetail.groupingTypeAll')}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                    isSelected={groupingType === 'primary'}
                    onClick={() => setAlbumArtistDetailGroupingType('primary')}
                >
                    {t('page.albumArtistDetail.groupingTypePrimary')}
                </DropdownMenu.Item>
            </DropdownMenu.Dropdown>
        </DropdownMenu>
    );
}
