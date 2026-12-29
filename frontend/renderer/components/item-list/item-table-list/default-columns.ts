import type {
    ItemGridListRowConfig,
    ItemTableListColumnConfig,
} from '/@/renderer/store/settings.store';

import i18n from '/@/i18n/i18n';
import { TableColumn } from '/@/shared/types/types';

export type DefaultTableColumn = {
    align: 'center' | 'end' | 'start';
    autoSize: boolean;
    isEnabled: boolean;
    label: string;
    pinned: 'left' | 'right' | null;
    value: TableColumn;
    width: number;
};

const column = (
    value: TableColumn,
    label: string,
    width: number,
    align: DefaultTableColumn['align'],
    options: Partial<Pick<DefaultTableColumn, 'autoSize' | 'isEnabled' | 'pinned'>> = {},
): DefaultTableColumn => ({
    align,
    autoSize: options.autoSize ?? false,
    isEnabled: options.isEnabled ?? false,
    label,
    pinned: options.pinned ?? null,
    value,
    width,
});

export const SONG_TABLE_COLUMNS: DefaultTableColumn[] = [
    column(TableColumn.ALBUM_GROUP, i18n.t('table.config.label.albumGroup'), 240, 'start', {
        pinned: 'left',
    }),
    column(TableColumn.ROW_INDEX, i18n.t('table.config.label.rowIndex'), 60, 'center', {
        isEnabled: true,
    }),
    column(TableColumn.IMAGE, i18n.t('table.config.label.image'), 70, 'center'),
    column(TableColumn.TITLE, i18n.t('table.config.label.title'), 300, 'start'),
    column(TableColumn.TITLE_COMBINED, i18n.t('table.config.label.titleCombined'), 300, 'start', {
        isEnabled: true,
    }),
    column(TableColumn.TITLE_ARTIST, i18n.t('table.config.label.titleArtist'), 300, 'start'),
    column(TableColumn.DURATION, i18n.t('table.config.label.duration'), 100, 'center', {
        isEnabled: true,
    }),
    column(TableColumn.ALBUM, i18n.t('table.config.label.album'), 300, 'start', {
        isEnabled: true,
    }),
    column(TableColumn.ALBUM_ARTIST, i18n.t('table.config.label.albumArtist'), 300, 'start', {
        autoSize: true,
    }),
    column(TableColumn.ARTIST, i18n.t('table.config.label.artist'), 300, 'start'),
    column(TableColumn.COMPOSER, i18n.t('table.config.label.composer'), 300, 'start'),
    column(TableColumn.DATE, i18n.t('table.config.label.date'), 240, 'center'),
    column(TableColumn.GENRE, i18n.t('table.config.label.genre'), 300, 'start', {
        isEnabled: true,
    }),
    column(TableColumn.GENRE_BADGE, i18n.t('table.config.label.genreBadge'), 300, 'start'),
    column(TableColumn.YEAR, i18n.t('table.config.label.year'), 200, 'center', { isEnabled: true }),
    column(TableColumn.RELEASE_YEAR, i18n.t('table.config.label.releaseYear'), 200, 'center'),
    column(TableColumn.RELEASE_DATE, i18n.t('table.config.label.releaseDate'), 240, 'center'),
    column(TableColumn.DISC_NUMBER, i18n.t('table.config.label.discNumber'), 100, 'center'),
    column(TableColumn.TRACK_NUMBER, i18n.t('table.config.label.trackNumber'), 100, 'center'),
    column(TableColumn.BIT_DEPTH, i18n.t('table.config.label.bitDepth'), 100, 'center'),
    column(TableColumn.BIT_RATE, i18n.t('table.config.label.bitrate'), 100, 'center'),
    column(TableColumn.CODEC, i18n.t('table.config.label.codec'), 100, 'center'),
    column(TableColumn.SAMPLE_RATE, i18n.t('table.config.label.sampleRate'), 100, 'center'),
    column(TableColumn.LAST_PLAYED, i18n.t('table.config.label.lastPlayed'), 150, 'center'),
    column(TableColumn.COMMENT, i18n.t('table.config.label.note'), 300, 'start'),
    column(TableColumn.CHANNELS, i18n.t('table.config.label.channels'), 100, 'center'),
    column(TableColumn.BPM, i18n.t('table.config.label.bpm'), 100, 'center'),
    column(TableColumn.DATE_ADDED, i18n.t('table.config.label.dateAdded'), 120, 'center'),
    column(TableColumn.PATH, i18n.t('table.config.label.path'), 300, 'start'),
    column(TableColumn.PLAY_COUNT, i18n.t('table.config.label.playCount'), 100, 'center'),
    column(TableColumn.SIZE, i18n.t('table.config.label.size'), 100, 'center'),
    column(TableColumn.USER_FAVORITE, i18n.t('table.config.label.favorite'), 60, 'center', {
        isEnabled: true,
    }),
    column(TableColumn.USER_RATING, i18n.t('table.config.label.rating'), 100, 'center'),
    column(TableColumn.ACTIONS, i18n.t('table.config.label.actions'), 60, 'center'),
];

export const PLAYLIST_SONG_TABLE_COLUMNS: DefaultTableColumn[] = SONG_TABLE_COLUMNS;

export const SEARCH_SONG_TABLE_COLUMNS: DefaultTableColumn[] = [
    ...SONG_TABLE_COLUMNS,
    column(TableColumn.ONLINE_SOURCE, i18n.t('setting.onlineSearch.sourceColumn'), 170, 'start'),
    column(TableColumn.ONLINE_ACTIONS, i18n.t('table.config.label.actions'), 132, 'end'),
];

export const ALBUM_TABLE_COLUMNS: DefaultTableColumn[] = [
    column(TableColumn.ROW_INDEX, i18n.t('table.config.label.rowIndex'), 60, 'center', {
        isEnabled: true,
    }),
    column(TableColumn.IMAGE, i18n.t('table.config.label.image'), 70, 'center'),
    column(TableColumn.TITLE, i18n.t('table.config.label.title'), 300, 'start'),
    column(TableColumn.TITLE_COMBINED, i18n.t('table.config.label.titleCombined'), 300, 'start', {
        isEnabled: true,
    }),
    column(TableColumn.TITLE_ARTIST, i18n.t('table.config.label.titleArtist'), 300, 'start'),
    column(TableColumn.DURATION, i18n.t('table.config.label.duration'), 100, 'center', {
        isEnabled: true,
    }),
    column(TableColumn.ALBUM_ARTIST, i18n.t('table.config.label.albumArtist'), 300, 'start', {
        autoSize: true,
    }),
    column(TableColumn.ARTIST, i18n.t('table.config.label.artist'), 300, 'start'),
    column(TableColumn.COMPOSER, i18n.t('table.config.label.composer'), 300, 'start'),
    column(TableColumn.SONG_COUNT, i18n.t('table.config.label.songCount'), 100, 'center'),
    column(TableColumn.GENRE, i18n.t('table.config.label.genre'), 300, 'start', {
        isEnabled: true,
    }),
    column(TableColumn.GENRE_BADGE, i18n.t('table.config.label.genreBadge'), 300, 'start'),
    column(TableColumn.RELEASE_DATE, i18n.t('table.config.label.releaseDate'), 240, 'center'),
    column(TableColumn.RELEASE_YEAR, i18n.t('table.config.label.releaseYear'), 200, 'center', {
        isEnabled: true,
    }),
    column(TableColumn.LAST_PLAYED, i18n.t('table.config.label.lastPlayed'), 150, 'center'),
    column(TableColumn.DATE_ADDED, i18n.t('table.config.label.dateAdded'), 120, 'center'),
    column(TableColumn.PLAY_COUNT, i18n.t('table.config.label.playCount'), 100, 'center'),
    column(TableColumn.USER_FAVORITE, i18n.t('table.config.label.favorite'), 60, 'center', {
        isEnabled: true,
    }),
    column(TableColumn.USER_RATING, i18n.t('table.config.label.rating'), 100, 'center'),
    column(TableColumn.ACTIONS, i18n.t('table.config.label.actions'), 60, 'center'),
];

export const ALBUM_ARTIST_TABLE_COLUMNS: DefaultTableColumn[] = [
    column(TableColumn.ROW_INDEX, i18n.t('table.config.label.rowIndex'), 60, 'center', {
        isEnabled: true,
    }),
    column(TableColumn.IMAGE, i18n.t('table.config.label.image'), 70, 'center'),
    column(TableColumn.TITLE, i18n.t('table.config.label.title'), 300, 'start'),
    column(TableColumn.TITLE_COMBINED, i18n.t('table.config.label.titleCombined'), 300, 'start', {
        autoSize: true,
        isEnabled: true,
    }),
    column(TableColumn.DURATION, i18n.t('table.config.label.duration'), 100, 'center'),
    column(TableColumn.BIOGRAPHY, i18n.t('table.config.label.biography'), 300, 'start'),
    column(TableColumn.GENRE, i18n.t('table.config.label.genre'), 300, 'start'),
    column(TableColumn.LAST_PLAYED, i18n.t('table.config.label.lastPlayed'), 150, 'center', {
        isEnabled: true,
    }),
    column(TableColumn.PLAY_COUNT, i18n.t('table.config.label.playCount'), 100, 'center', {
        isEnabled: true,
    }),
    column(TableColumn.ALBUM_COUNT, i18n.t('filter.albumCount'), 100, 'center', {
        isEnabled: true,
    }),
    column(TableColumn.SONG_COUNT, i18n.t('table.config.label.songCount'), 100, 'center', {
        isEnabled: true,
    }),
    column(TableColumn.USER_FAVORITE, i18n.t('table.config.label.favorite'), 60, 'center', {
        isEnabled: true,
    }),
    column(TableColumn.USER_RATING, i18n.t('table.config.label.rating'), 100, 'center'),
    column(TableColumn.ACTIONS, i18n.t('table.config.label.actions'), 60, 'center'),
];

export const PLAYLIST_TABLE_COLUMNS: DefaultTableColumn[] = [
    column(TableColumn.ROW_INDEX, i18n.t('table.config.label.rowIndex'), 60, 'center', {
        isEnabled: true,
    }),
    column(TableColumn.IMAGE, i18n.t('table.config.label.image'), 70, 'center'),
    column(TableColumn.TITLE, i18n.t('table.config.label.title'), 300, 'start'),
    column(TableColumn.TITLE_COMBINED, i18n.t('table.config.label.titleCombined'), 300, 'start', {
        autoSize: true,
        isEnabled: true,
    }),
    column(TableColumn.DURATION, i18n.t('table.config.label.duration'), 100, 'center', {
        isEnabled: true,
    }),
    column(TableColumn.OWNER, i18n.t('table.config.label.owner'), 150, 'center', {
        isEnabled: true,
    }),
    column(TableColumn.SONG_COUNT, i18n.t('table.config.label.songCount'), 100, 'center', {
        isEnabled: true,
    }),
    column(TableColumn.ACTIONS, i18n.t('table.config.label.actions'), 60, 'center'),
];

export const GENRE_TABLE_COLUMNS: DefaultTableColumn[] = [
    column(TableColumn.ROW_INDEX, i18n.t('table.config.label.rowIndex'), 60, 'center', {
        isEnabled: true,
    }),
    column(TableColumn.TITLE, i18n.t('table.config.label.title'), 300, 'start', {
        autoSize: true,
        isEnabled: true,
    }),
    column(TableColumn.SONG_COUNT, i18n.t('table.config.label.songCount'), 100, 'center', {
        isEnabled: true,
    }),
    column(TableColumn.ALBUM_COUNT, i18n.t('table.config.label.albumCount'), 100, 'center', {
        isEnabled: true,
    }),
    column(TableColumn.ACTIONS, i18n.t('table.config.label.actions'), 60, 'center'),
];

export const pickTableColumns = (options: {
    alignCenterColumns?: TableColumn[];
    alignLeftColumns?: TableColumn[];
    alignRightColumns?: TableColumn[];
    autoSizeColumns?: TableColumn[];
    columns: DefaultTableColumn[];
    columnWidths?: Partial<Record<TableColumn, number>>;
    enabledColumns: TableColumn[];
    pickColumns?: TableColumn[];
    pinnedLeftColumns?: TableColumn[];
    pinnedRightColumns?: TableColumn[];
}): ItemTableListColumnConfig[] => {
    const {
        alignCenterColumns = [],
        alignLeftColumns = [],
        alignRightColumns = [],
        autoSizeColumns = [],
        columns,
        columnWidths = {},
        enabledColumns,
        pickColumns = [],
        pinnedLeftColumns = [],
        pinnedRightColumns = [],
    } = options;

    const enabled = new Set(enabledColumns);
    const picked = new Set(pickColumns);
    const byId = new Map(columns.map((column) => [column.value, column]));
    const lookup = (ids: TableColumn[]) =>
        ids.map((id) => byId.get(id)).filter((column) => column !== undefined);

    let ordered = columns;
    if (enabled.size) {
        const disabled = picked.size
            ? lookup(pickColumns.filter((id) => !enabled.has(id)))
            : columns.filter(({ value }) => !enabled.has(value));
        ordered = [...lookup(enabledColumns), ...disabled];
    }

    return ordered
        .filter(({ value }) => !picked.size || picked.has(value))
        .map(({ align, value: id, width }) => {
            if (alignCenterColumns.includes(id)) align = 'center';
            else if (alignLeftColumns.includes(id)) align = 'start';
            else if (alignRightColumns.includes(id)) align = 'end';

            let pinned: DefaultTableColumn['pinned'] = null;
            if (pinnedLeftColumns.includes(id)) pinned = 'left';
            else if (pinnedRightColumns.includes(id)) pinned = 'right';

            return {
                align,
                autoSize: autoSizeColumns.includes(id),
                id,
                isEnabled: enabled.has(id),
                pinned,
                width: columnWidths[id] ?? width,
            };
        });
};

export const pickGridRows = (
    options: Parameters<typeof pickTableColumns>[0],
): ItemGridListRowConfig[] => {
    const columns = pickTableColumns(options);
    return columns.map((column) => ({
        align: 'start',
        id: column.id,
        isEnabled: column.isEnabled,
    }));
};
