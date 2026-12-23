import type {
    ItemListSettings,
    ItemTableListColumnConfig,
    SettingsState,
} from '/@/renderer/store/settings.store';

import { TableColumn as Column, ItemListKey as List } from '/@/shared/types/types';

const trackLists = [
    List.SONG,
    List.PLAYLIST_SONG,
    List.QUEUE_SONG,
    List.FULL_SCREEN,
    List.SIDE_QUEUE,
];
const songLists = [...trackLists, List.FOLDER, List.ALBUM_ARTIST_SONG, List.GENRE_SONG];

export function migrateListColumns(lists: SettingsState['lists'], version: number) {
    if (version <= 14) addAudioFormat(lists);

    if (version <= 21) {
        for (const key of [...trackLists, List.ALBUM, List.ALBUM_DETAIL]) {
            const columns = lists[key]?.table?.columns;
            if (!columns) continue;
            if (version <= 20) {
                insertMissing(
                    columns,
                    disabledColumn(Column.TITLE_ARTIST, 300, 'start'),
                    Column.TITLE_COMBINED,
                    'after',
                );
            }
            insertMissing(
                columns,
                disabledColumn(Column.COMPOSER, 300, 'start'),
                Column.ARTIST,
                'after',
            );
        }
    }

    if (version <= 22) {
        for (const list of Object.values(lists)) {
            const table: Partial<ItemListSettings['table']> | undefined = list?.table;
            if (table && typeof table === 'object' && !('enableHeader' in table))
                table.enableHeader = true;
        }
    }

    if (version <= 26) {
        for (const key of songLists) {
            const columns = lists[key]?.table?.columns;
            if (columns && !columns.some(({ id }) => id === Column.ALBUM_GROUP)) {
                columns.push(disabledColumn(Column.ALBUM_GROUP, 240, 'start', 'left'));
            }
        }
    }

    if (version < 29) {
        for (const key of [...songLists, List.ALBUM_DETAIL]) addDates(lists[key]?.table?.columns);
        addDates(lists[List.ALBUM]?.detail?.columns);
    }
}

function addAudioFormat(lists: Partial<Record<string, ItemListSettings>>) {
    // These two lowercase keys predate fullScreen and sideQueue.
    for (const key of [
        List.SONG,
        List.PLAYLIST_SONG,
        List.QUEUE_SONG,
        List.ALBUM_DETAIL,
        'fullscreen',
        'sidequeue',
    ]) {
        lists[key]?.table.columns.push(
            disabledColumn(Column.BIT_DEPTH, 100),
            disabledColumn(Column.SAMPLE_RATE, 100),
        );
    }
}

function addDates(columns?: ItemTableListColumnConfig[]) {
    if (!columns) return;
    insertMissing(columns, disabledColumn(Column.YEAR, 200), Column.RELEASE_YEAR, 'before');
    insertMissing(columns, disabledColumn(Column.DATE, 240), Column.RELEASE_DATE, 'before');
}

// Migration values are historical, independent of the current default column catalog.
function disabledColumn(
    id: Column,
    width: number,
    align: ItemTableListColumnConfig['align'] = 'center',
    pinned: ItemTableListColumnConfig['pinned'] = null,
): ItemTableListColumnConfig {
    return { align, autoSize: false, id, isEnabled: false, pinned, width };
}

function insertMissing(
    columns: ItemTableListColumnConfig[],
    column: ItemTableListColumnConfig,
    anchor: Column,
    position: 'after' | 'before',
) {
    if (columns.some(({ id }) => id === column.id)) return;
    const index = columns.findIndex(({ id }) => id === anchor);
    if (index < 0) columns.push(column);
    else columns.splice(position === 'before' ? index : index + 1, 0, column);
}
