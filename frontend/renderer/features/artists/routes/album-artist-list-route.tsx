import { AlbumArtistListContent } from '/@/renderer/features/artists/components/album-artist-list-content';
import { AlbumArtistListHeader } from '/@/renderer/features/artists/components/artist-list-header';
import { LibraryRoute } from '/@/renderer/features/shared/components/library-route';
import { ItemListKey } from '/@/shared/types/types';

export default function AlbumArtistListRoute() {
    return (
        <LibraryRoute header={<AlbumArtistListHeader />} listKey={ItemListKey.ALBUM_ARTIST}>
            <AlbumArtistListContent />
        </LibraryRoute>
    );
}
