import { ArtistListContent } from '/@/renderer/features/artists/components/artist-list-content';
import { ArtistListHeader } from '/@/renderer/features/artists/components/artist-list-header';
import { LibraryRoute } from '/@/renderer/features/shared/components/library-route';
import { ItemListKey } from '/@/shared/types/types';

export default function ArtistListRoute() {
    return (
        <LibraryRoute header={<ArtistListHeader />} listKey={ItemListKey.ARTIST}>
            <ArtistListContent />
        </LibraryRoute>
    );
}
