import { ArtistSongPage, useArtistSongPage } from '../components/artist-song-page';

import { useArtistTopSongs } from '/@/renderer/features/artists/api/use-artist-top-songs';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { Spinner } from '/@/shared/components/spinner/spinner';

const AlbumArtistDetailTopSongsListRoute = () => {
    const { id, name, onlineTopSongs } = useArtistSongPage();
    const { error, loading, songs } = useArtistTopSongs(id, name || '', onlineTopSongs);
    if (loading) return <Spinner container />;
    if (error && !songs.length) throw error;

    return <ArtistSongPage id={id} name={name} songs={songs} title="topSongsFrom" />;
};

export default function AlbumArtistDetailTopSongsListRouteWithBoundary() {
    return (
        <PageErrorBoundary>
            <AlbumArtistDetailTopSongsListRoute />
        </PageErrorBoundary>
    );
}
