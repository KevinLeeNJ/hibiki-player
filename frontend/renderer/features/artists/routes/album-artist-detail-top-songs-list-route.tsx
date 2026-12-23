import { useSuspenseQuery } from '@tanstack/react-query';

import { ArtistSongPage, useArtistSongPage } from '../components/artist-song-page';

import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { useLocalStorage } from '/@/shared/hooks/use-local-storage';

const AlbumArtistDetailTopSongsListRoute = () => {
    const [topSongsQueryType] = useLocalStorage<'community' | 'personal'>({
        defaultValue: 'community',
        key: 'album-artist-top-songs-query-type',
    });

    const { id, name, serverId } = useArtistSongPage();
    const topSongsQuery = useSuspenseQuery(
        artistsQueries.topSongs({
            query: {
                artist: name || '',
                artistId: id,
                type: topSongsQueryType,
            },
            serverId,
        }),
    );

    return (
        <ArtistSongPage
            id={id}
            name={name}
            songs={topSongsQuery.data?.items ?? []}
            title="topSongsFrom"
        />
    );
};

export default function AlbumArtistDetailTopSongsListRouteWithBoundary() {
    return (
        <PageErrorBoundary>
            <AlbumArtistDetailTopSongsListRoute />
        </PageErrorBoundary>
    );
}
