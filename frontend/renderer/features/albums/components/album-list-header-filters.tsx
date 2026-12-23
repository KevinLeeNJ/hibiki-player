import {
    ALBUM_TABLE_COLUMNS,
    SONG_TABLE_COLUMNS,
} from '/@/renderer/components/item-list/item-table-list/default-columns';
import { LibraryListHeader } from '/@/renderer/features/shared/components/library-list-header';
import { ListConfigMenu } from '/@/renderer/features/shared/components/list-config-menu';
import { ListDisplayTypeToggleButton } from '/@/renderer/features/shared/components/list-display-type-toggle-button';
import { LibraryItem } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

export const AlbumListHeaderFilters = ({ toggleGenreTarget }: { toggleGenreTarget?: boolean }) => {
    return (
        <LibraryListHeader itemType={LibraryItem.ALBUM} toggleGenreTarget={toggleGenreTarget}>
            <ListDisplayTypeToggleButton enableDetail listKey={ItemListKey.ALBUM} />
            <ListConfigMenu
                detailConfig={{
                    optionsConfig: {
                        autoFitColumns: { hidden: true },
                    },
                    tableColumnsData: SONG_TABLE_COLUMNS,
                    tableKey: 'detail',
                }}
                listKey={ItemListKey.ALBUM}
                tableColumnsData={ALBUM_TABLE_COLUMNS}
            />
        </LibraryListHeader>
    );
};
