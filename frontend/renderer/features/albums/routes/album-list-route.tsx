import { useQuery } from '@tanstack/react-query';
import { Suspense, useMemo } from 'react';
import { useParams } from 'react-router';

import { useGridRows } from '/@/renderer/components/item-list/helpers/use-grid-rows';
import { ItemGridList } from '/@/renderer/components/item-list/item-grid-list/item-grid-list';
import { AlbumListContent } from '/@/renderer/features/albums/components/album-list-content';
import { AlbumListHeader } from '/@/renderer/features/albums/components/album-list-header';
import { isOnlineArtistId } from '/@/renderer/features/artists/api/merge-streaming';
import { onlineStreamingQueries } from '/@/renderer/features/artists/api/online-streaming-queries';
import {
    OnlineArtistRouteHeader,
    useOnlineArtistRouteData,
} from '/@/renderer/features/artists/components/online-artist-route-shared';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryRoute } from '/@/renderer/features/shared/components/library-route';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { searchLibraryItems } from '/@/renderer/features/shared/utils';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { LibraryItem } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

export default function AlbumListRoute() {
    const { albumArtistId, artistId } = useParams();
    const routeArtistId = artistId || albumArtistId;

    if (isOnlineArtistId(routeArtistId)) {
        return (
            <PageErrorBoundary>
                <Suspense fallback={<Spinner container />}>
                    <OnlineArtistDiscographyRoute routeId={routeArtistId!} />
                </Suspense>
            </PageErrorBoundary>
        );
    }

    return (
        <LibraryRoute header={<AlbumListHeader />} listKey={ItemListKey.ALBUM}>
            <AlbumListContent />
        </LibraryRoute>
    );
}

function OnlineArtistDiscographyRoute({ routeId }: { routeId: string }) {
    const rows = useGridRows(LibraryItem.ALBUM, ItemListKey.ALBUM);
    const {
        debouncedSearchTerm,
        detailQuery,
        parsed,
        platforms,
        resolvedName,
        searchTerm,
        setSearchTerm,
    } = useOnlineArtistRouteData(routeId);

    const albumsQuery = useQuery({
        ...onlineStreamingQueries.artistAlbums({
            initialArtist: detailQuery.data.artist,
            limit: 60,
            nameHint: resolvedName,
            platforms,
            routeId,
        }),
        enabled: Boolean(resolvedName || parsed?.artistId),
    });

    const albums = useMemo(() => {
        const list = albumsQuery.data?.length ? albumsQuery.data : detailQuery.data.albums;
        return searchLibraryItems(list, debouncedSearchTerm, LibraryItem.ALBUM);
    }, [albumsQuery.data, debouncedSearchTerm, detailQuery.data.albums]);

    const isLoading = albumsQuery.isFetching && albums.length === 0;

    return (
        <AnimatedPage>
            <OnlineArtistRouteHeader
                badgeCount={albums.length}
                isLoading={isLoading}
                playItemType={LibraryItem.SONG}
                playSongs={detailQuery.data.topSongs}
                playVariant="filled"
                searchTerm={searchTerm}
                setSearchTerm={setSearchTerm}
                title={resolvedName}
            />
            {isLoading ? (
                <Spinner container />
            ) : (
                <ItemGridList
                    data={albums}
                    enableDrag={false}
                    enableExpansion
                    itemType={LibraryItem.ALBUM}
                    rows={rows}
                />
            )}
        </AnimatedPage>
    );
}
