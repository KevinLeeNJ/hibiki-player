import clsx from 'clsx';
import formatDuration from 'format-duration';
import { useMemo } from 'react';

import styles from './text-column.module.css';

import {
    ColumnNullFallback,
    ColumnSkeletonFixed,
    ColumnSkeletonVariable,
    ItemTableListInnerColumn,
    TableColumnTextContainer,
} from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import {
    formatDateAbsolute,
    formatDateRelative,
    formatPartialIsoDateUTC,
    formatSizeString,
} from '/@/renderer/utils/format';
import { resolveSongPath } from '/@/renderer/utils/resolve-song-path';
import { SEPARATOR_STRING } from '/@/shared/api/utils';
import { TableColumn } from '/@/shared/types/types';

type Row = Record<string, unknown>;

function formatValue(type: TableColumn, value: unknown, row: Row) {
    const text = typeof value === 'string' ? value : null;
    const number = typeof value === 'number' ? value : null;
    switch (type) {
        case TableColumn.ALBUM_COUNT:
        case TableColumn.PLAY_COUNT:
        case TableColumn.SONG_COUNT:
            return number?.toLocaleString();
        case TableColumn.BIOGRAPHY:
        case TableColumn.COMMENT:
            return text || null;
        case TableColumn.BIT_DEPTH:
        case TableColumn.BIT_RATE:
        case TableColumn.BPM:
        case TableColumn.CHANNELS:
        case TableColumn.DISC_NUMBER:
        case TableColumn.SAMPLE_RATE:
        case TableColumn.TRACK_NUMBER:
            return number;
        case TableColumn.DATE:
            return text ? formatPartialIsoDateUTC(text) : null;
        case TableColumn.DATE_ADDED:
            return text ? formatDateAbsolute(text) || null : null;
        case TableColumn.DURATION:
            return number !== null ? formatDuration(number) : null;
        case TableColumn.LAST_PLAYED:
            return text !== null ? formatDateRelative(text) : null;
        case TableColumn.PATH:
            return text !== null ? resolveSongPath(text) || null : null;
        case TableColumn.RELEASE_DATE:
            return releaseDate(row, value) || null;
        case TableColumn.RELEASE_YEAR:
            return releaseYear(row);
        case TableColumn.SIZE:
            return number !== null ? formatSizeString(number) : null;
        case TableColumn.YEAR:
            return typeof row.year === 'number' ? row.year : null;
        default:
            return text;
    }
}

function releaseDate(row: Row, fallback: unknown) {
    const date = row.releaseDate || fallback;
    if (typeof date !== 'string' || !date) return null;
    const formatted = formatPartialIsoDateUTC(date);
    const original = row.originalDate;
    return row.releaseDate && typeof original === 'string' && original && original !== date
        ? `${formatPartialIsoDateUTC(original)}${SEPARATOR_STRING}${formatted}`
        : formatted;
}

function releaseYear(row: Row) {
    const { originalYear, releaseYear } = row;
    if (typeof releaseYear !== 'number') return null;
    return typeof originalYear === 'number' && originalYear > 0 && originalYear !== releaseYear
        ? `${originalYear}${SEPARATOR_STRING}${releaseYear}`
        : releaseYear;
}

const wrappedColumns = new Set([
    TableColumn.DATE_ADDED,
    TableColumn.LAST_PLAYED,
    TableColumn.PATH,
    TableColumn.RELEASE_DATE,
]);

export function ValueColumn(props: ItemTableListInnerColumn) {
    const { columnIndex, columns, rowIndex, type } = props;
    const row = (props.getRowItem?.(rowIndex) ?? props.data[rowIndex]) as Row | undefined;
    const value =
        type === TableColumn.CODEC
            ? (row?.codec ?? row?.container)
            : row?.[columns[columnIndex].id];
    const content = useMemo(() => row && formatValue(type, value, row), [row, type, value]);
    const longText = type === TableColumn.BIOGRAPHY || type === TableColumn.COMMENT;
    if (content == null) {
        if (value === null) return <ColumnNullFallback {...props} />;
        return longText || type === TableColumn.PATH ? (
            <ColumnSkeletonVariable {...props} />
        ) : (
            <ColumnSkeletonFixed {...props} />
        );
    }
    const className = longText
        ? clsx(styles.textContainer, {
              [styles.compact]: props.size === 'compact',
              [styles.large]: props.size === 'large',
          })
        : undefined;
    return (
        <TableColumnTextContainer {...props} className={className}>
            {wrappedColumns.has(type) ? <span>{content}</span> : content}
        </TableColumnTextContainer>
    );
}
