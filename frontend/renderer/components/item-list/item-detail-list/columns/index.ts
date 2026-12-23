import formatDuration from 'format-duration';
import React, { type ReactNode } from 'react';

import type { ItemDetailListCellProps } from './types';

import { ActionsColumn } from './actions-column';
import { AlbumArtistColumn } from './album-artist-column';
import { ArtistColumn } from './artist-column';
import { DefaultColumn } from './default-column';
import { FavoriteColumn } from './favorite-column';
import { GenreBadgeColumn } from './genre-badge-column';
import { GenreColumn } from './genre-column';
import { ImageColumn } from './image-column';
import { RatingColumn } from './rating-column';
import { ReleaseDateColumn } from './release-date-column';
import { RowIndexColumn } from './row-index-column';
import { TitleArtistColumn } from './title-artist-column';
import { TitleColumn } from './title-column';
import { TitleCombinedColumn } from './title-combined-column';
import { TrackNumberColumn } from './track-number-column';

import {
    formatDateAbsolute,
    formatDateRelative,
    formatPartialIsoDateUTC,
    formatSizeString,
} from '/@/renderer/utils/format';
import { resolveSongPath } from '/@/renderer/utils/resolve-song-path';
import { TableColumn } from '/@/shared/types/types';

type CellComponent = (props: ItemDetailListCellProps) => ReactNode;

const blank = '\u00a0';
const COLUMN_MAP: Partial<Record<TableColumn, CellComponent>> = {
    [TableColumn.ACTIONS]: ActionsColumn,
    [TableColumn.ALBUM]: ({ song }) => song.album ?? blank,
    [TableColumn.ALBUM_ARTIST]: AlbumArtistColumn,
    [TableColumn.ARTIST]: ArtistColumn,
    [TableColumn.BIT_DEPTH]: ({ song }) => song.bitDepth,
    [TableColumn.BIT_RATE]: ({ song }) => (song.bitRate != null ? `${song.bitRate} kbps` : blank),
    [TableColumn.BPM]: ({ song }) => song.bpm ?? blank,
    [TableColumn.CHANNELS]: ({ song }) => (song.channels != null ? String(song.channels) : blank),
    [TableColumn.CODEC]: ({ song }) => song.codec ?? song.container ?? blank,
    [TableColumn.COMMENT]: ({ song }) => song.comment ?? blank,
    [TableColumn.COMPOSER]: ({ song }) => {
        const composers = song.participants?.composer;
        if (!composers?.length) return blank;
        return composers.map((a) => a.name).join(', ');
    },
    [TableColumn.DATE]: ({ song }) => (song.date ? formatPartialIsoDateUTC(song.date) : blank),
    [TableColumn.DATE_ADDED]: ({ song }) =>
        song.createdAt ? formatDateAbsolute(song.createdAt) : blank,
    [TableColumn.DISC_NUMBER]: ({ song }) => String(song.discNumber ?? 1),
    [TableColumn.DURATION]: ({ song }) => formatDuration(song.duration),
    [TableColumn.GENRE]: GenreColumn,
    [TableColumn.GENRE_BADGE]: GenreBadgeColumn,
    [TableColumn.IMAGE]: ImageColumn,
    [TableColumn.LAST_PLAYED]: ({ song }) =>
        song.lastPlayedAt ? formatDateRelative(song.lastPlayedAt) : blank,
    [TableColumn.PATH]: ({ song }) => resolveSongPath(song.path) ?? blank,
    [TableColumn.PLAY_COUNT]: ({ song }) => (song.playCount ? String(song.playCount) : blank),
    [TableColumn.RELEASE_DATE]: ReleaseDateColumn,
    [TableColumn.RELEASE_YEAR]: ({ song }) => (song.releaseYear ? String(song.releaseYear) : blank),
    [TableColumn.ROW_INDEX]: RowIndexColumn,
    [TableColumn.SAMPLE_RATE]: ({ song }) => (song.sampleRate ? `${song.sampleRate} Hz` : blank),
    [TableColumn.SIZE]: ({ song }) => (song.size ? formatSizeString(song.size) : blank),
    [TableColumn.TITLE]: TitleColumn,
    [TableColumn.TITLE_ARTIST]: TitleArtistColumn,
    [TableColumn.TITLE_COMBINED]: TitleCombinedColumn,
    [TableColumn.TRACK_NUMBER]: TrackNumberColumn,
    [TableColumn.USER_FAVORITE]: FavoriteColumn,
    [TableColumn.USER_RATING]: RatingColumn,
    [TableColumn.YEAR]: ({ song }) => (song.year ? String(song.year) : blank),
};

export type DetailListCellComponentProps = ItemDetailListCellProps & { columnId?: string };

export function getDetailListCellComponent(
    columnId: string | TableColumn,
): (props: DetailListCellComponentProps) => ReactNode {
    const Component = COLUMN_MAP[columnId as TableColumn];
    if (Component) {
        return Component as (props: DetailListCellComponentProps) => ReactNode;
    }
    return (props: DetailListCellComponentProps) =>
        React.createElement(DefaultColumn, {
            columnId: props.columnId ?? (columnId as string),
            song: props.song,
        });
}
