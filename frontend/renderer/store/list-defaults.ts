import type {
    DataTableProps,
    ItemGridListRowConfig,
    ItemListSettings,
    ItemTableListColumnConfig,
    SettingsState,
} from '/@/renderer/store/settings.store';

import {
    ALBUM_ARTIST_TABLE_COLUMNS,
    ALBUM_TABLE_COLUMNS,
    type DefaultTableColumn,
    GENRE_TABLE_COLUMNS,
    pickGridRows,
    pickTableColumns,
    PLAYLIST_TABLE_COLUMNS,
    SEARCH_SONG_TABLE_COLUMNS,
    SONG_TABLE_COLUMNS,
} from '/@/renderer/components/item-list/item-table-list/default-columns';
import {
    TableColumn as Column,
    ItemListKey,
    ListDisplayType,
    ListPaginationType,
} from '/@/shared/types/types';

const defaultColumns = (columns: DefaultTableColumn[]): ItemTableListColumnConfig[] =>
    columns.map(({ align, autoSize, isEnabled, pinned, value, width }) => ({
        align,
        autoSize,
        id: value,
        isEnabled,
        pinned,
        width,
    }));

const tableStyle = {
    enableAlternateRowColors: false,
    enableHeader: true,
    enableHorizontalBorders: false,
    enableRowHoverHighlight: true,
    enableVerticalBorders: false,
    size: 'default',
} as const;

export function createListDefaults(): SettingsState['lists'] {
    const fullScreen = defaultColumns(SONG_TABLE_COLUMNS);
    for (const column of fullScreen) {
        if (column.id === Column.ROW_INDEX) column.isEnabled = false;
    }
    return {
        [ItemListKey.ALBUM]: albumList(),
        [ItemListKey.ALBUM_ARTIST]: artistList([Column.USER_FAVORITE]),
        [ItemListKey.ALBUM_DETAIL]: list(albumTracks()),
        [ItemListKey.ARTIST]: artistList([
            Column.ALBUM_COUNT,
            Column.SONG_COUNT,
            Column.PLAY_COUNT,
            Column.LAST_PLAYED,
            Column.USER_FAVORITE,
            Column.USER_RATING,
        ]),
        [ItemListKey.FULL_SCREEN]: list(fullScreen, [], { enableHeader: false }),
        [ItemListKey.GENRE]: genreList(),
        [ItemListKey.PLAYLIST]: playlistList(),
        [ItemListKey.PLAYLIST_ALBUM]: albumList(),
        [ItemListKey.PLAYLIST_SONG]: songList(ListPaginationType.INFINITE),
        [ItemListKey.QUEUE_SONG]: list(defaultColumns(SONG_TABLE_COLUMNS)),
        [ItemListKey.SEARCH_SONG]: searchSongList(),
        [ItemListKey.SIDE_QUEUE]: list(
            pickTableColumns({
                autoSizeColumns: [Column.TITLE_COMBINED],
                columns: SONG_TABLE_COLUMNS,
                enabledColumns: [
                    Column.ROW_INDEX,
                    Column.TITLE_COMBINED,
                    Column.DURATION,
                    Column.USER_FAVORITE,
                ],
            }),
        ),
        [ItemListKey.SONG]: songList(ListPaginationType.PAGINATED),
    };
}

function albumList(): ItemListSettings {
    const rows = pickGridRows({
        columns: ALBUM_TABLE_COLUMNS,
        enabledColumns: [Column.TITLE, Column.ALBUM_ARTIST, Column.RELEASE_YEAR],
        pickColumns: [
            Column.TITLE,
            Column.DURATION,
            Column.ALBUM_ARTIST,
            Column.BIT_RATE,
            Column.BPM,
            Column.DATE_ADDED,
            Column.GENRE,
            Column.PLAY_COUNT,
            Column.SONG_COUNT,
            Column.RELEASE_DATE,
            Column.RELEASE_YEAR,
            Column.LAST_PLAYED,
        ],
    });
    return {
        ...list(defaultColumns(ALBUM_TABLE_COLUMNS), rows),
        display: ListDisplayType.GRID,
    };
}

function albumTracks() {
    return pickTableColumns({
        columns: SONG_TABLE_COLUMNS,
        columnWidths: {
            [Column.ACTIONS]: 60,
            [Column.DURATION]: 100,
            [Column.TITLE]: 400,
            [Column.TRACK_NUMBER]: 50,
            [Column.USER_FAVORITE]: 60,
        },
        enabledColumns: [Column.TRACK_NUMBER, Column.TITLE, Column.DURATION, Column.USER_FAVORITE],
    });
}

function artistList(extra: Column[]): ItemListSettings {
    const columns = pickTableColumns({
        autoSizeColumns: [Column.TITLE_COMBINED],
        columns: ALBUM_ARTIST_TABLE_COLUMNS,
        enabledColumns: [Column.ROW_INDEX, Column.TITLE_COMBINED, ...extra],
    });
    const rows = pickGridRows({
        columns: ALBUM_ARTIST_TABLE_COLUMNS,
        enabledColumns: [Column.TITLE],
        pickColumns: [Column.TITLE, Column.PLAY_COUNT, Column.ALBUM_COUNT, Column.SONG_COUNT],
    });
    return { ...list(columns, rows), display: ListDisplayType.GRID };
}

function genreList() {
    return list(
        defaultColumns(GENRE_TABLE_COLUMNS),
        pickGridRows({
            columns: GENRE_TABLE_COLUMNS,
            enabledColumns: [Column.TITLE, Column.SONG_COUNT, Column.ALBUM_COUNT],
            pickColumns: [Column.TITLE, Column.ALBUM_COUNT, Column.SONG_COUNT],
        }),
    );
}

function list(
    columns: ItemTableListColumnConfig[],
    rows: ItemGridListRowConfig[] = [],
    table: Partial<Omit<DataTableProps, 'columns'>> = {},
): ItemListSettings {
    return {
        display: ListDisplayType.TABLE,
        grid: { itemGap: 'sm', itemsPerRow: 6, itemsPerRowEnabled: false, rows, size: 'default' },
        itemsPerPage: 100,
        pagination: ListPaginationType.INFINITE,
        table: { autoFitColumns: true, columns, ...tableStyle, ...table },
    };
}

function playlistList() {
    return list(
        pickTableColumns({
            autoSizeColumns: [Column.TITLE_COMBINED],
            columns: PLAYLIST_TABLE_COLUMNS,
            enabledColumns: [
                Column.ROW_INDEX,
                Column.TITLE_COMBINED,
                Column.DURATION,
                Column.SONG_COUNT,
            ],
        }),
        pickGridRows({
            columns: PLAYLIST_TABLE_COLUMNS,
            enabledColumns: [Column.TITLE],
            pickColumns: [Column.TITLE, Column.SONG_COUNT],
        }),
    );
}

function searchSongList(): ItemListSettings {
    const columns = pickTableColumns({
        autoSizeColumns: [Column.TITLE_COMBINED],
        columns: SEARCH_SONG_TABLE_COLUMNS,
        enabledColumns: [
            Column.ROW_INDEX,
            Column.TITLE_COMBINED,
            Column.ALBUM,
            Column.ONLINE_SOURCE,
            Column.DURATION,
            Column.USER_FAVORITE,
            Column.ONLINE_ACTIONS,
        ],
    });
    return list(columns, songGridRows());
}

function songGridRows(): ItemGridListRowConfig[] {
    return pickGridRows({
        columns: SONG_TABLE_COLUMNS,
        enabledColumns: [Column.TITLE, Column.ARTIST],
        pickColumns: [
            Column.TITLE,
            Column.ARTIST,
            Column.DURATION,
            Column.BIT_RATE,
            Column.BPM,
            Column.CODEC,
            Column.DATE,
            Column.DATE_ADDED,
            Column.GENRE,
            Column.LAST_PLAYED,
            Column.RELEASE_DATE,
            Column.RELEASE_YEAR,
            Column.TRACK_NUMBER,
            Column.YEAR,
        ],
    });
}

function songList(pagination: ListPaginationType): ItemListSettings {
    return { ...list(defaultColumns(SONG_TABLE_COLUMNS), songGridRows()), pagination };
}
