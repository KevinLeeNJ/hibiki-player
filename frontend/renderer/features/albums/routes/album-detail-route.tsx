import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { Suspense, useEffect, useMemo, useRef } from 'react';
import { generatePath, useLocation, useNavigate, useParams } from 'react-router';

import { NativeScrollArea } from '/@/renderer/components/native-scroll-area/native-scroll-area';
import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { AlbumDetailContent } from '/@/renderer/features/albums/components/album-detail-content';
import { AlbumDetailHeader } from '/@/renderer/features/albums/components/album-detail-header';
import {
    getMusicStreamingPlatforms,
    isOnlineAlbumId,
    isSameEntityId,
} from '/@/renderer/features/artists/api/merge-streaming';
import {
    createFallbackAlbum,
    onlineStreamingQueries,
} from '/@/renderer/features/artists/api/online-streaming-queries';
import { useExactLocalAlbumId } from '/@/renderer/features/artists/utils/use-resolve-local-entity';
import { useEnrichedAlbum } from '/@/renderer/features/metadata-enrichment/use-metadata-enrichment';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryContainer } from '/@/renderer/features/shared/components/library-container';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { useDetailBackdropOverride } from '/@/renderer/features/shared/hooks/use-detail-backdrop-override';
import { AppRoute } from '/@/renderer/router/routes';
import {
    useAlbumBackground,
    useCurrentServerId,
    useLastfmApiKey,
    useOnlineSearchSettings,
} from '/@/renderer/store';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Album, LibraryItem, ServerType, Song } from '/@/shared/types/domain-types';

const OnlineAlbumDetailRoute = ({ albumId }: { albumId: string }) => {
    const scrollAreaRef = useRef<HTMLDivElement>(null);
    const headerRef = useRef<HTMLDivElement>(null);
    const { albumBackground } = useAlbumBackground();
    const serverId = useCurrentServerId();
    const onlineSearch = useOnlineSearchSettings();
    const lastfmApiKey = useLastfmApiKey();
    const location = useLocation();
    const navigate = useNavigate();
    const stateItem = (location.state as null | { item?: Album | Song })?.item;

    const initialAlbum = useMemo<Album | undefined>(() => {
        if (!stateItem) return undefined;
        if (stateItem._itemType === LibraryItem.ALBUM && isSameEntityId(stateItem.id, albumId)) {
            return stateItem;
        }
        if (stateItem._itemType === LibraryItem.SONG && stateItem.album) {
            return {
                _itemType: LibraryItem.ALBUM,
                _serverId: stateItem._serverId,
                _serverType: ServerType.LOCAL,
                albumArtistName: stateItem.albumArtistName || stateItem.artistName || '',
                albumArtists: stateItem.albumArtists || stateItem.artists || [],
                artists: stateItem.artists || [],
                blurHash: null,
                comment: null,
                createdAt: stateItem.createdAt,
                discs: null,
                dominantColor: null,
                duration: null,
                explicitStatus: null,
                gain: null,
                genres: [],
                id: albumId,
                imageId: null,
                imageUrl: stateItem.imageUrl,
                isCompilation: false,
                lastPlayedAt: null,
                mbzId: null,
                mbzReleaseGroupId: null,
                missing: false,
                name: stateItem.album,
                originalDate: null,
                originalYear: stateItem.year,
                participants: null,
                peak: null,
                playCount: null,
                ratedAt: null,
                recordLabels: [],
                releaseDate: stateItem.releaseDate,
                releaseType: 'album',
                releaseTypes: ['album'],
                releaseYear: stateItem.releaseYear,
                size: null,
                songCount: null,
                songs: [],
                sortName: stateItem.album,
                starredAt: null,
                tags: null,
                thumbHash: null,
                trackYearRange: null,
                updatedAt: stateItem.updatedAt,
                userFavorite: false,
                userRating: null,
                version: null,
            };
        }
        return undefined;
    }, [albumId, stateItem]);

    const platforms = useMemo(
        () => getMusicStreamingPlatforms(onlineSearch.platforms, onlineSearch.enabled),
        [onlineSearch.enabled, onlineSearch.platforms],
    );

    const detailQuery = useQuery({
        ...onlineStreamingQueries.albumDetail({
            initialAlbum,
            lastfmApiKey: lastfmApiKey || undefined,
            platforms,
            routeId: albumId,
        }),
    });

    const localAlbumName =
        initialAlbum?.name ||
        (stateItem?._itemType === LibraryItem.SONG ? stateItem.album : stateItem?.name) ||
        undefined;
    const localArtistName =
        initialAlbum?.albumArtists?.[0]?.name ||
        initialAlbum?.albumArtistName ||
        (stateItem?._itemType === LibraryItem.SONG
            ? stateItem.artists?.[0]?.name || stateItem.artistName
            : stateItem?.albumArtistName) ||
        undefined;
    const localAlbumId = useExactLocalAlbumId(localAlbumName, localArtistName);

    useEffect(() => {
        if (!localAlbumId) return;
        navigate(generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId: localAlbumId }), {
            replace: true,
        });
    }, [localAlbumId, navigate]);

    const fallbackAlbum = useMemo(
        () => initialAlbum ?? createFallbackAlbum(albumId),
        [albumId, initialAlbum],
    );
    const album = detailQuery.data ?? fallbackAlbum;
    const isLoadingSongs = detailQuery.isPending && (album.songs?.length ?? 0) === 0;

    useDetailBackdropOverride({
        enabled: albumBackground,
        imageUrl: album.imageUrl || undefined,
        itemType: LibraryItem.ALBUM,
        serverId,
    });

    return (
        <AnimatedPage key={`album-detail-${albumId}`}>
            <NativeScrollArea
                pageHeaderProps={{
                    children: (
                        <LibraryHeaderBar>
                            <LibraryHeaderBar.PlayButton
                                itemType={LibraryItem.ALBUM}
                                songs={album.songs ?? []}
                                variant="default"
                            />
                            <LibraryHeaderBar.Title>{album.name}</LibraryHeaderBar.Title>
                        </LibraryHeaderBar>
                    ),
                    offset: 200,
                    target: headerRef,
                }}
                ref={scrollAreaRef}
            >
                <LibraryContainer>
                    <AlbumDetailHeader
                        albumData={album}
                        isOnline
                        ref={headerRef as React.Ref<HTMLDivElement>}
                    />
                    <AlbumDetailContent
                        albumData={album}
                        isLoadingSongs={isLoadingSongs}
                        isOnline
                    />
                </LibraryContainer>
            </NativeScrollArea>
        </AnimatedPage>
    );
};

const LocalAlbumDetailRoute = ({ albumId }: { albumId: string }) => {
    const scrollAreaRef = useRef<HTMLDivElement>(null);
    const headerRef = useRef<HTMLDivElement>(null);
    const { albumBackground } = useAlbumBackground();

    const serverId = useCurrentServerId();

    const detailQuery = useSuspenseQuery({
        ...albumQueries.detail({ query: { id: albumId }, serverId }),
    });
    const enrichedAlbum = useEnrichedAlbum(detailQuery.data);
    const albumImageId = detailQuery.data?.imageId || undefined;
    const albumImageUrl = detailQuery.data?.imageUrl || enrichedAlbum.imageUrl || undefined;

    useDetailBackdropOverride({
        enabled: albumBackground,
        imageId: albumImageId,
        imageUrl: albumImageUrl,
        itemType: LibraryItem.ALBUM,
        serverId,
    });

    return (
        <AnimatedPage key={`album-detail-${albumId}`}>
            <NativeScrollArea
                pageHeaderProps={{
                    children: (
                        <LibraryHeaderBar>
                            <LibraryHeaderBar.PlayButton
                                ids={[albumId]}
                                itemType={LibraryItem.ALBUM}
                                variant="default"
                            />
                            <LibraryHeaderBar.Title>{detailQuery.data.name}</LibraryHeaderBar.Title>
                        </LibraryHeaderBar>
                    ),
                    offset: 200,
                    target: headerRef,
                }}
                ref={scrollAreaRef}
            >
                <LibraryContainer>
                    <AlbumDetailHeader ref={headerRef as React.Ref<HTMLDivElement>} />
                    <AlbumDetailContent />
                </LibraryContainer>
            </NativeScrollArea>
        </AnimatedPage>
    );
};

const AlbumDetailRoute = () => {
    const { albumId } = useParams() as { albumId: string };
    const isOnline = isOnlineAlbumId(albumId);

    if (isOnline) {
        return <OnlineAlbumDetailRoute albumId={albumId} />;
    }

    return (
        <Suspense fallback={<Spinner container />} key={`album-detail-suspense-${albumId}`}>
            <LocalAlbumDetailRoute albumId={albumId} />
        </Suspense>
    );
};

const AlbumDetailRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <AlbumDetailRoute />
        </PageErrorBoundary>
    );
};

export default AlbumDetailRouteWithBoundary;
