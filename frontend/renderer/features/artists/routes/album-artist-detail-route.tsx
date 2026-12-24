import {
    useQuery,
    UseQueryResult,
    useSuspenseQuery,
    UseSuspenseQueryResult,
} from '@tanstack/react-query';
import { Suspense, useEffect, useMemo, useRef } from 'react';
import { generatePath, useLocation, useNavigate, useParams } from 'react-router';

import { NativeScrollArea } from '/@/renderer/components/native-scroll-area/native-scroll-area';
import { useNativeScrollPersist } from '/@/renderer/components/native-scroll-area/use-native-scroll-persist';
import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import {
    getMusicStreamingPlatforms,
    isOnlineArtistId,
    isSameEntityId,
    parseOnlineArtistId,
} from '/@/renderer/features/artists/api/merge-streaming';
import {
    createFallbackArtistBundle,
    onlineStreamingQueries,
} from '/@/renderer/features/artists/api/online-streaming-queries';
import { AlbumArtistDetailContent } from '/@/renderer/features/artists/components/album-artist-detail-content';
import { AlbumArtistDetailHeader } from '/@/renderer/features/artists/components/album-artist-detail-header';
import { useExactLocalArtistId } from '/@/renderer/features/artists/utils/use-resolve-local-entity';
import {
    toSongAnchorHints,
    useEnrichedArtist,
} from '/@/renderer/features/metadata-enrichment/use-metadata-enrichment';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryContainer } from '/@/renderer/features/shared/components/library-container';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { useDetailBackdropOverride } from '/@/renderer/features/shared/hooks/use-detail-backdrop-override';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { AppRoute } from '/@/renderer/router/routes';
import {
    useArtistBackground,
    useCurrentServer,
    useCurrentServerId,
    useLastfmApiKey,
    useOnlineSearchSettings,
} from '/@/renderer/store';
import { Spinner } from '/@/shared/components/spinner/spinner';
import {
    AlbumArtist,
    AlbumArtistDetailResponse,
    AlbumListResponse,
    AlbumListSort,
    LibraryItem,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';

const OnlineAlbumArtistDetailRouteContent = ({ routeId }: { routeId: string }) => {
    const scrollAreaRef = useRef<HTMLDivElement>(null);
    const headerRef = useRef<HTMLDivElement>(null);
    const serverId = useCurrentServerId();
    const { artistBackground } = useArtistBackground();
    const onlineSearch = useOnlineSearchSettings();
    const lastfmApiKey = useLastfmApiKey();
    const location = useLocation();
    const navigate = useNavigate();
    const stateArtist = (location.state as null | { item?: AlbumArtist })?.item;
    const initialArtist = isSameEntityId(stateArtist?.id, routeId) ? stateArtist : undefined;
    const parsed = useMemo(() => parseOnlineArtistId(routeId), [routeId]);
    const localArtistId = useExactLocalArtistId(initialArtist?.name || parsed?.name);

    useEffect(() => {
        if (!localArtistId) return;
        navigate(
            generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
                albumArtistId: localArtistId,
            }),
            { replace: true },
        );
    }, [localArtistId, navigate]);
    const platforms = useMemo(
        () => getMusicStreamingPlatforms(onlineSearch.platforms, onlineSearch.enabled),
        [onlineSearch.enabled, onlineSearch.platforms],
    );

    useNativeScrollPersist({ enabled: true, scrollRef: scrollAreaRef });

    const bundleQuery = useQuery(
        onlineStreamingQueries.artistDetail({
            initialArtist,
            lastfmApiKey: lastfmApiKey || undefined,
            nameHint: initialArtist?.name || parsed?.name,
            platforms,
            routeId,
        }),
    );

    const fallbackBundle = useMemo(
        () =>
            createFallbackArtistBundle(routeId, initialArtist, initialArtist?.name || parsed?.name),
        [initialArtist, parsed?.name, routeId],
    );
    const bundle = bundleQuery.data ?? fallbackBundle;
    const sampleSongs = useMemo(() => toSongAnchorHints(bundle.topSongs, 2), [bundle.topSongs]);
    const sampleSongsReady = !bundleQuery.isFetching;

    const detailQuery = useMemo(
        () =>
            ({
                data: bundle.artist,
                isError: bundleQuery.isError,
                isLoading: false,
                isPending: false,
            }) as unknown as UseSuspenseQueryResult<AlbumArtistDetailResponse, Error>,
        [bundle.artist, bundleQuery.isError],
    );

    const albumsQuery = useMemo(
        () =>
            ({
                data: {
                    items: bundle.albums,
                    startIndex: 0,
                    totalRecordCount: bundle.albums.length,
                },
                isError: bundleQuery.isError,
                isLoading: bundleQuery.isFetching && bundle.albums.length === 0,
                isPending: bundleQuery.isFetching && bundle.albums.length === 0,
            }) as unknown as UseQueryResult<AlbumListResponse, Error>,
        [bundle.albums, bundleQuery.isError, bundleQuery.isFetching],
    );

    useDetailBackdropOverride({
        enabled: artistBackground,
        imageUrl: bundle.artist.imageUrl || undefined,
        itemType: LibraryItem.ALBUM_ARTIST,
        serverId,
    });

    return (
        <AnimatedPage key={`album-artist-detail-${routeId}`}>
            <NativeScrollArea
                pageHeaderProps={{
                    children: (
                        <LibraryHeaderBar>
                            <LibraryHeaderBar.PlayButton
                                itemType={LibraryItem.ALBUM_ARTIST}
                                songs={bundle.topSongs}
                                variant="default"
                            />
                            <LibraryHeaderBar.Title>{bundle.artist.name}</LibraryHeaderBar.Title>
                        </LibraryHeaderBar>
                    ),
                    offset: 200,
                    target: headerRef,
                }}
                ref={scrollAreaRef}
            >
                <LibraryContainer>
                    <AlbumArtistDetailHeader
                        albumsQuery={albumsQuery}
                        detailQuery={detailQuery}
                        isOnline
                        onlineTopSongs={bundle.topSongs}
                        ref={headerRef as React.Ref<HTMLDivElement>}
                        sampleSongs={sampleSongs}
                        sampleSongsReady={sampleSongsReady}
                    />
                    <AlbumArtistDetailContent
                        albumsQuery={albumsQuery}
                        detailQuery={detailQuery}
                        isOnline
                        onlineBundle={{ ...bundle, isFetching: bundleQuery.isFetching }}
                        sampleSongs={sampleSongs}
                        sampleSongsReady={sampleSongsReady}
                    />
                </LibraryContainer>
            </NativeScrollArea>
        </AnimatedPage>
    );
};

const LocalAlbumArtistDetailRouteContent = ({ routeId }: { routeId: string }) => {
    const scrollAreaRef = useRef<HTMLDivElement>(null);
    const headerRef = useRef<HTMLDivElement>(null);
    const server = useCurrentServer();
    const serverId = useCurrentServerId();
    const { artistBackground } = useArtistBackground();

    useNativeScrollPersist({ enabled: true, scrollRef: scrollAreaRef });

    const location = useLocation();
    const stateArtist = (location.state as null | { item?: AlbumArtist })?.item;
    const initialArtist = isSameEntityId(stateArtist?.id, routeId) ? stateArtist : undefined;

    const detailQuery = useSuspenseQuery({
        ...artistsQueries.albumArtistDetail({ query: { id: routeId }, serverId: server?.id }),
        ...(initialArtist ? { initialData: initialArtist, initialDataUpdatedAt: 0 } : {}),
    });

    const albumsQuery = useQuery(
        albumQueries.list({
            query: {
                artistIds: [routeId],
                limit: -1,
                sortBy: AlbumListSort.RELEASE_DATE,
                sortOrder: SortOrder.DESC,
                startIndex: 0,
            },
            serverId,
        }),
    );

    const sampleSongsQuery = useQuery({
        ...songsQueries.list({
            query: {
                artistIds: [routeId],
                limit: 2,
                sortBy: SongListSort.PLAY_COUNT,
                sortOrder: SortOrder.DESC,
                startIndex: 0,
            },
            serverId,
        }),
        enabled: Boolean(serverId && routeId),
        retry: false,
        staleTime: 1000 * 60 * 30,
    });
    const sampleSongs = useMemo(
        () => toSongAnchorHints(sampleSongsQuery.data?.items, 2),
        [sampleSongsQuery.data?.items],
    );
    const sampleSongsReady = !sampleSongsQuery.isPending;

    const enrichedArtist = useEnrichedArtist(
        detailQuery.data,
        false,
        sampleSongs,
        sampleSongsReady,
    );
    const hasManualUpload = Boolean(detailQuery.data?.uploadedImage);
    const primaryImageId = detailQuery.data?.imageId || undefined;
    const enrichedImageUrl = enrichedArtist.imageUrl || undefined;
    const primaryImageUrl = detailQuery.data?.imageUrl || undefined;

    const overrideImageId = hasManualUpload
        ? primaryImageId
        : enrichedImageUrl
          ? undefined
          : primaryImageId;
    const overrideImageUrl = hasManualUpload
        ? primaryImageId
            ? undefined
            : enrichedImageUrl || primaryImageUrl
        : enrichedImageUrl || (primaryImageId ? undefined : primaryImageUrl);

    useDetailBackdropOverride({
        enabled: artistBackground,
        imageId: overrideImageId,
        imageUrl: overrideImageUrl,
        itemType: LibraryItem.ALBUM_ARTIST,
        serverId,
    });

    return (
        <AnimatedPage key={`album-artist-detail-${routeId}`}>
            <NativeScrollArea
                pageHeaderProps={{
                    children: (
                        <LibraryHeaderBar>
                            <LibraryHeaderBar.PlayButton
                                ids={[routeId]}
                                itemType={LibraryItem.ALBUM_ARTIST}
                                variant="default"
                            />
                            <LibraryHeaderBar.Title>
                                {detailQuery.data?.name}
                            </LibraryHeaderBar.Title>
                        </LibraryHeaderBar>
                    ),
                    offset: 200,
                    target: headerRef,
                }}
                ref={scrollAreaRef}
            >
                <LibraryContainer>
                    <AlbumArtistDetailHeader
                        albumsQuery={albumsQuery}
                        detailQuery={detailQuery}
                        ref={headerRef as React.Ref<HTMLDivElement>}
                        sampleSongs={sampleSongs}
                        sampleSongsReady={sampleSongsReady}
                    />
                    <AlbumArtistDetailContent
                        albumsQuery={albumsQuery}
                        detailQuery={detailQuery}
                        sampleSongs={sampleSongs}
                        sampleSongsReady={sampleSongsReady}
                    />
                </LibraryContainer>
            </NativeScrollArea>
        </AnimatedPage>
    );
};

const AlbumArtistDetailRoute = () => {
    const { albumArtistId, artistId } = useParams() as {
        albumArtistId?: string;
        artistId?: string;
    };
    const routeId = (artistId || albumArtistId) as string;
    const isOnline = isOnlineArtistId(routeId);

    if (isOnline) {
        return <OnlineAlbumArtistDetailRouteContent routeId={routeId} />;
    }

    return (
        <Suspense fallback={<Spinner container />} key={`album-artist-detail-suspense-${routeId}`}>
            <LocalAlbumArtistDetailRouteContent routeId={routeId} />
        </Suspense>
    );
};

const AlbumArtistDetailRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <AlbumArtistDetailRoute />
        </PageErrorBoundary>
    );
};

export default AlbumArtistDetailRouteWithBoundary;
