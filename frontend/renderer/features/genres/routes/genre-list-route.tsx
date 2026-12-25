import { GenreListContent } from '/@/renderer/features/genres/components/genre-list-content';
import { GenreListHeader } from '/@/renderer/features/genres/components/genre-list-header';
import { LibraryRoute } from '/@/renderer/features/shared/components/library-route';
import { ItemListKey } from '/@/shared/types/types';

export default function GenreListRoute() {
    return (
        <LibraryRoute header={<GenreListHeader />} listKey={ItemListKey.GENRE}>
            <GenreListContent />
        </LibraryRoute>
    );
}
