import { useSuspenseQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useParams } from 'react-router';

import { NativeScrollArea } from '/@/renderer/components/native-scroll-area/native-scroll-area';
import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { AlbumDetailContent } from '/@/renderer/features/albums/components/album-detail-content';
import { AlbumDetailHeader } from '/@/renderer/features/albums/components/album-detail-header';
import { useEnrichedAlbum } from '/@/renderer/features/metadata-enrichment/use-metadata-enrichment';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryContainer } from '/@/renderer/features/shared/components/library-container';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { useAlbumBackground, useCurrentServerId } from '/@/renderer/store';
import {
    isDefaultPlaceholderImageUrl,
    useAmbientBackdropStore,
} from '/@/renderer/store/ambient-backdrop.store';
import { LibraryItem } from '/@/shared/types/domain-types';

const AlbumDetailRoute = () => {
    const scrollAreaRef = useRef<HTMLDivElement>(null);
    const headerRef = useRef<HTMLDivElement>(null);
    const { albumBackground } = useAlbumBackground();
    const setDetailOverride = useAmbientBackdropStore((state) => state.setDetailOverride);

    const { albumId } = useParams() as { albumId: string };
    const serverId = useCurrentServerId();

    const detailQuery = useSuspenseQuery({
        ...albumQueries.detail({ query: { id: albumId }, serverId }),
    });
    const enrichedAlbum = useEnrichedAlbum(detailQuery.data);
    const albumImageId = detailQuery.data?.imageId || undefined;
    const rawAlbumImageUrl = detailQuery.data?.imageUrl || enrichedAlbum.imageUrl || undefined;
    const albumImageUrl =
        rawAlbumImageUrl && !isDefaultPlaceholderImageUrl(rawAlbumImageUrl)
            ? rawAlbumImageUrl
            : undefined;

    useEffect(() => {
        if (!albumBackground || (!albumImageId && !albumImageUrl)) {
            setDetailOverride(null);
            return () => {
                setDetailOverride(null);
            };
        }

        setDetailOverride({
            imageId: albumImageId,
            imageUrl: albumImageId ? undefined : albumImageUrl,
            itemType: LibraryItem.ALBUM,
            serverId,
        });

        return () => {
            setDetailOverride(null);
        };
    }, [albumBackground, albumImageId, albumImageUrl, serverId, setDetailOverride]);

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

const AlbumDetailRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <AlbumDetailRoute />
        </PageErrorBoundary>
    );
};

export default AlbumDetailRouteWithBoundary;
