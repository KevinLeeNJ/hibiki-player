import { PlaylistListContent } from '/@/renderer/features/playlists/components/playlist-list-content';
import { PlaylistListHeader } from '/@/renderer/features/playlists/components/playlist-list-header';
import { LibraryRoute } from '/@/renderer/features/shared/components/library-route';
import { ItemListKey } from '/@/shared/types/types';

export default function PlaylistListRoute() {
    return (
        <LibraryRoute header={<PlaylistListHeader />} listKey={ItemListKey.PLAYLIST}>
            <PlaylistListContent />
        </LibraryRoute>
    );
}
