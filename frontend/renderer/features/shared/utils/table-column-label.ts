import type { TFunction } from 'i18next';

import { TableColumn } from '/@/shared/types/types';

const TABLE_COLUMN_LABEL_KEYS: Partial<Record<TableColumn, string>> = {
    [TableColumn.ACTIONS]: 'table.config.label.actions',
    [TableColumn.ALBUM]: 'table.config.label.album',
    [TableColumn.ALBUM_ARTIST]: 'table.config.label.albumArtist',
    [TableColumn.ALBUM_COUNT]: 'table.config.label.albumCount',
    [TableColumn.ALBUM_GROUP]: 'table.config.label.albumGroup',
    [TableColumn.ARTIST]: 'table.config.label.artist',
    [TableColumn.BIOGRAPHY]: 'table.config.label.biography',
    [TableColumn.BIT_DEPTH]: 'table.config.label.bitDepth',
    [TableColumn.BIT_RATE]: 'table.config.label.bitrate',
    [TableColumn.BPM]: 'table.config.label.bpm',
    [TableColumn.CHANNELS]: 'table.config.label.channels',
    [TableColumn.CODEC]: 'table.config.label.codec',
    [TableColumn.COMMENT]: 'table.config.label.note',
    [TableColumn.COMPOSER]: 'table.config.label.composer',
    [TableColumn.DATE]: 'table.config.label.date',
    [TableColumn.DATE_ADDED]: 'table.config.label.dateAdded',
    [TableColumn.DISC_NUMBER]: 'table.config.label.discNumber',
    [TableColumn.DURATION]: 'table.config.label.duration',
    [TableColumn.GENRE]: 'table.config.label.genre',
    [TableColumn.GENRE_BADGE]: 'table.config.label.genreBadge',
    [TableColumn.IMAGE]: 'table.config.label.image',
    [TableColumn.LAST_PLAYED]: 'table.config.label.lastPlayed',
    [TableColumn.ONLINE_ACTIONS]: 'table.config.label.actions',
    [TableColumn.ONLINE_SOURCE]: 'setting.onlineSearch.sourceColumn',
    [TableColumn.OWNER]: 'table.config.label.owner',
    [TableColumn.PATH]: 'table.config.label.path',
    [TableColumn.PLAY_COUNT]: 'table.config.label.playCount',
    [TableColumn.RELEASE_DATE]: 'table.config.label.releaseDate',
    [TableColumn.RELEASE_YEAR]: 'table.config.label.releaseYear',
    [TableColumn.ROW_INDEX]: 'table.config.label.rowIndex',
    [TableColumn.SAMPLE_RATE]: 'table.config.label.sampleRate',
    [TableColumn.SIZE]: 'table.config.label.size',
    [TableColumn.SONG_COUNT]: 'table.config.label.songCount',
    [TableColumn.TITLE]: 'table.config.label.title',
    [TableColumn.TITLE_ARTIST]: 'table.config.label.titleArtist',
    [TableColumn.TITLE_COMBINED]: 'table.config.label.titleCombined',
    [TableColumn.TRACK_NUMBER]: 'table.config.label.trackNumber',
    [TableColumn.USER_FAVORITE]: 'table.config.label.favorite',
    [TableColumn.USER_RATING]: 'table.config.label.rating',
    [TableColumn.YEAR]: 'table.config.label.year',
};

export const getTableColumnLabel = (columnId: string, fallback: string, t: TFunction): string => {
    const key = TABLE_COLUMN_LABEL_KEYS[columnId as TableColumn];
    return key ? t(key, { defaultValue: fallback }) : fallback;
};
