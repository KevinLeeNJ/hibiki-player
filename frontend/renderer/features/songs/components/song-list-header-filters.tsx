import { SONG_TABLE_COLUMNS } from '/@/renderer/components/item-list/item-table-list/default-columns';
import { LibraryListHeader } from '/@/renderer/features/shared/components/library-list-header';
import {
    ListConfigMenu,
    SONG_DISPLAY_TYPES,
} from '/@/renderer/features/shared/components/list-config-menu';
import { ListDisplayTypeToggleButton } from '/@/renderer/features/shared/components/list-display-type-toggle-button';
import { LibraryItem } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

export const SongListHeaderFilters = ({ toggleGenreTarget }: { toggleGenreTarget?: boolean }) => {
    return (
        <LibraryListHeader itemType={LibraryItem.SONG} toggleGenreTarget={toggleGenreTarget}>
            <ListDisplayTypeToggleButton listKey={ItemListKey.SONG} />
            <ListConfigMenu
                displayTypes={SONG_DISPLAY_TYPES}
                listKey={ItemListKey.SONG}
                tableColumnsData={SONG_TABLE_COLUMNS}
            />
        </LibraryListHeader>
    );
};
