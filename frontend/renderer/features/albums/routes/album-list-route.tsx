import { AlbumListContent } from '/@/renderer/features/albums/components/album-list-content';
import { AlbumListHeader } from '/@/renderer/features/albums/components/album-list-header';
import { LibraryRoute } from '/@/renderer/features/shared/components/library-route';
import { ItemListKey } from '/@/shared/types/types';

export default function AlbumListRoute() {
    return (
        <LibraryRoute header={<AlbumListHeader />} listKey={ItemListKey.ALBUM}>
            <AlbumListContent />
        </LibraryRoute>
    );
}
