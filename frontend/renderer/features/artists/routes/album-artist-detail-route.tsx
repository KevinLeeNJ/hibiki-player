import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { Suspense, useMemo, useRef } from 'react';
import { useLocation, useParams } from 'react-router';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { NativeScrollArea } from '/@/renderer/components/native-scroll-area/native-scroll-area';
import { useNativeScrollPersist } from '/@/renderer/components/native-scroll-area/use-native-scroll-persist';
import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { AlbumArtistDetailContent } from '/@/renderer/features/artists/components/album-artist-detail-content';
import { AlbumArtistDetailHeader } from '/@/renderer/features/artists/components/album-artist-detail-header';
import {
    toSongAnchorHints,
    useEnrichedArtist,
} from '/@/renderer/features/metadata-enrichment/use-metadata-enrichment';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import {
    LibraryBackgroundImage,
    LibraryBackgroundOverlay,
} from '/@/renderer/features/shared/components/library-background-overlay';
import { LibraryContainer } from '/@/renderer/features/shared/components/library-container';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { useFastAverageColor } from '/@/renderer/hooks';
import { useArtistBackground, useCurrentServer, useCurrentServerId } from '/@/renderer/store';
import { Spinner } from '/@/shared/components/spinner/spinner';
import {
    AlbumArtist,
    AlbumListSort,
    LibraryItem,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';

const AlbumArtistDetailRouteContent = () => {
    const scrollAreaRef = useRef<HTMLDivElement>(null);
    const headerRef = useRef<HTMLDivElement>(null);
    const server = useCurrentServer();
    const serverId = useCurrentServerId();
    const { artistBackground, artistBackgroundBlur } = useArtistBackground();

    useNativeScrollPersist({ enabled: true, scrollRef: scrollAreaRef });

    const { albumArtistId, artistId } = useParams() as {
        albumArtistId?: string;
        artistId?: string;
    };
    const location = useLocation();
    const routeId = (artistId || albumArtistId) as string;
    const stateArtist = (location.state as null | { item?: AlbumArtist })?.item;
    const initialArtist = stateArtist?.id === routeId ? stateArtist : undefined;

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

    const imageUrl = useItemImageUrl({
        id: detailQuery.data?.imageId || undefined,
        imageUrl: detailQuery.data?.imageUrl,
        itemType: LibraryItem.ALBUM_ARTIST,
        type: 'header',
    });

    const libraryBackgroundImageUrl = useItemImageUrl({
        id: detailQuery.data?.imageId || undefined,
        imageUrl: detailQuery.data?.imageUrl,
        itemType: LibraryItem.ALBUM_ARTIST,
        type: 'itemCard',
    });

    const deferPrimary =
        !hasManualUpload && enrichedArtist.shouldDeferPrimary && !enrichedArtist.imageUrl;
    const selectedImageUrl = hasManualUpload
        ? imageUrl || enrichedArtist.imageUrl
        : deferPrimary
          ? undefined
          : enrichedArtist.imageUrl || imageUrl;
    const backgroundImageUrl = hasManualUpload
        ? libraryBackgroundImageUrl || enrichedArtist.imageUrl
        : deferPrimary
          ? undefined
          : enrichedArtist.imageUrl || libraryBackgroundImageUrl;

    const { background: backgroundColor } = useFastAverageColor({
        id: artistId,
        src: selectedImageUrl,
        srcLoaded: true,
    });

    const background = backgroundColor;

    const showBlurredImage = artistBackground;

    // if (isColorLoading) {
    //     return <Spinner container />;
    // }

    return (
        <AnimatedPage key={`album-artist-detail-${routeId}`}>
            <NativeScrollArea
                pageHeaderProps={{
                    backgroundColor: backgroundColor || undefined,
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
                {showBlurredImage ? (
                    <LibraryBackgroundImage
                        blur={artistBackgroundBlur}
                        headerRef={headerRef}
                        imageUrl={backgroundImageUrl || ''}
                    />
                ) : (
                    <LibraryBackgroundOverlay backgroundColor={background} headerRef={headerRef} />
                )}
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

    return (
        <Suspense fallback={<Spinner container />} key={`album-artist-detail-suspense-${routeId}`}>
            <AlbumArtistDetailRouteContent />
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
