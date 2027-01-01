import { Suspense, useMemo } from 'react';
import { useParams } from 'react-router';

import { ListContext } from '/@/renderer/context/list-context';
import { isOnlineArtistId } from '/@/renderer/features/artists/api/merge-streaming';
import { useArtistTopSongs } from '/@/renderer/features/artists/api/use-artist-top-songs';
import { ArtistSongTable } from '/@/renderer/features/artists/components/artist-song-table';
import {
    OnlineArtistRouteHeader,
    useOnlineArtistRouteData,
} from '/@/renderer/features/artists/components/online-artist-route-shared';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryRoute } from '/@/renderer/features/shared/components/library-route';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { searchLibraryItems } from '/@/renderer/features/shared/utils';
import { SongListContent } from '/@/renderer/features/songs/components/song-list-content';
import { SongListHeader } from '/@/renderer/features/songs/components/song-list-header';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { LibraryItem } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

export default function SongListRoute() {
    const { albumArtistId, artistId } = useParams();
    const routeArtistId = artistId || albumArtistId;

    if (isOnlineArtistId(routeArtistId)) {
        return (
            <PageErrorBoundary>
                <Suspense fallback={<Spinner container />}>
                    <OnlineArtistSongsRoute routeId={routeArtistId!} />
                </Suspense>
            </PageErrorBoundary>
        );
    }

    return (
        <LibraryRoute header={<SongListHeader />} listKey={ItemListKey.SONG}>
            <SongListContent />
        </LibraryRoute>
    );
}

function OnlineArtistSongsRoute({ routeId }: { routeId: string }) {
    const { debouncedSearchTerm, detailQuery, resolvedName, searchTerm, setSearchTerm } =
        useOnlineArtistRouteData(routeId);

    const { loading, songs: topSongs } = useArtistTopSongs(
        routeId,
        resolvedName,
        detailQuery.data.topSongs,
    );

    const filteredSongs = useMemo(
        () => searchLibraryItems(topSongs, debouncedSearchTerm, LibraryItem.SONG),
        [debouncedSearchTerm, topSongs],
    );
    const contextValue = useMemo(() => ({ id: routeId, pageKey: LibraryItem.SONG }), [routeId]);
    const isLoading = (detailQuery.isFetching || loading) && filteredSongs.length === 0;

    return (
        <AnimatedPage>
            <ListContext.Provider value={contextValue}>
                <OnlineArtistRouteHeader
                    badgeCount={filteredSongs.length}
                    isLoading={isLoading}
                    playItemType={LibraryItem.SONG}
                    playSongs={filteredSongs}
                    searchTerm={searchTerm}
                    setSearchTerm={setSearchTerm}
                    title={resolvedName}
                />
                {isLoading ? <Spinner container /> : <ArtistSongTable songs={filteredSongs} />}
            </ListContext.Provider>
        </AnimatedPage>
    );
}
