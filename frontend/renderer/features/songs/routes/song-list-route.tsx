import { LibraryRoute } from '/@/renderer/features/shared/components/library-route';
import { SongListContent } from '/@/renderer/features/songs/components/song-list-content';
import { SongListHeader } from '/@/renderer/features/songs/components/song-list-header';
import { ItemListKey } from '/@/shared/types/types';

export default function SongListRoute() {
    return (
        <LibraryRoute header={<SongListHeader />} listKey={ItemListKey.SONG}>
            <SongListContent />
        </LibraryRoute>
    );
}
