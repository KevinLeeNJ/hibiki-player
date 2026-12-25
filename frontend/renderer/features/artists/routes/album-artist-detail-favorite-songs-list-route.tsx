import { useSuspenseQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useParams } from 'react-router';

import { ArtistSongPage, useArtistSongPage } from '../components/artist-song-page';

import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { isOnlineArtistId } from '/@/renderer/features/artists/api/merge-streaming';
import { AlbumArtistDetailFavoriteSongsListHeaderFilters } from '/@/renderer/features/artists/components/album-artist-detail-favorite-songs-list-header-filters';
import { applyClientSideSongFilters } from '/@/renderer/features/playlists/hooks/use-playlist-track-list';
import { FilterBar } from '/@/renderer/features/shared/components/filter-bar';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { useSearchTermFilter } from '/@/renderer/features/shared/hooks/use-search-term-filter';
import { FILTER_KEYS, searchLibraryItems } from '/@/renderer/features/shared/utils';
import { useAppStore } from '/@/renderer/store/app.store';
import { sortSongList } from '/@/shared/api/utils';
import { useLocalStorage } from '/@/shared/hooks/use-local-storage';
import { LibraryItem } from '/@/shared/types/domain-types';

const OnlineFavoriteSongsListRoute = () => {
    const { id, name } = useArtistSongPage();
    return <ArtistSongPage id={id} name={name} songs={[]} title="favoriteSongsFrom" />;
};

const LocalFavoriteSongsListRoute = () => {
    const [favoriteSongsQueryType] = useLocalStorage<'favorite' | 'rating'>({
        defaultValue: 'favorite',
        key: 'album-artist-favorite-songs-query-type',
    });

    const { id, name, serverId } = useArtistSongPage();
    const favoriteSongsQuery = useSuspenseQuery(
        artistsQueries.favoriteSongs({
            query: {
                artistId: id,
                type: favoriteSongsQueryType,
            },
            serverId,
        }),
    );

    const songs = useMemo(
        () => favoriteSongsQuery?.data?.items || [],
        [favoriteSongsQuery?.data?.items],
    );

    const { sortBy, sortOrder } = useAppStore((state) => state.albumArtistDetailFavoriteSongsSort);
    const { searchTerm } = useSearchTermFilter();

    const sortedSongs = useMemo(() => {
        const filtered = applyClientSideSongFilters(songs, {
            [FILTER_KEYS.SHARED.SEARCH_TERM]: searchTerm,
        });
        const searched = searchTerm
            ? searchLibraryItems(filtered, searchTerm, LibraryItem.SONG)
            : filtered;
        return sortSongList(searched, sortBy, sortOrder);
    }, [songs, sortBy, sortOrder, searchTerm]);

    return (
        <ArtistSongPage id={id} name={name} songs={sortedSongs} title="favoriteSongsFrom">
            <FilterBar>
                <AlbumArtistDetailFavoriteSongsListHeaderFilters />
            </FilterBar>
        </ArtistSongPage>
    );
};

const AlbumArtistDetailFavoriteSongsListRoute = () => {
    const { albumArtistId, artistId } = useParams();
    const id = (artistId || albumArtistId) as string;

    if (isOnlineArtistId(id)) {
        return <OnlineFavoriteSongsListRoute />;
    }

    return <LocalFavoriteSongsListRoute />;
};

export default function AlbumArtistDetailFavoriteSongsListRouteWithBoundary() {
    return (
        <PageErrorBoundary>
            <AlbumArtistDetailFavoriteSongsListRoute />
        </PageErrorBoundary>
    );
}
