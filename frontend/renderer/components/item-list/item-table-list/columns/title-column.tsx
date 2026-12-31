import type { ItemListItem } from '/@/renderer/components/item-list/types';

import clsx from 'clsx';
import { CSSProperties } from 'react';
import { Link } from 'react-router';

import { OnlineSourceIconBadge } from './online-source-badge';
import { TableCover } from './table-cover';
import plainStyles from './title-column.module.css';
import styles from './title-combined-column.module.css';

import { getTitlePath } from '/@/renderer/components/item-list/helpers/get-title-path';
import {
    ColumnNullFallback,
    ColumnSkeletonVariable,
    ItemTableListInnerColumn,
    TableColumnContainer,
} from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { useIsActiveRow } from '/@/renderer/components/item-list/item-table-list/item-table-list-context';
import { JoinedArtists } from '/@/renderer/features/albums/components/joined-artists';
import { ExplicitIndicator } from '/@/shared/components/explicit-indicator/explicit-indicator';
import { Icon } from '/@/shared/components/icon/icon';
import { Text } from '/@/shared/components/text/text';
import { LibraryItem, QueueSong } from '/@/shared/types/domain-types';
import { TableColumn } from '/@/shared/types/types';

const songColumns = new Set([
    LibraryItem.FOLDER,
    LibraryItem.PLAYLIST_SONG,
    LibraryItem.QUEUE_SONG,
    LibraryItem.SONG,
]);

type Item = NonNullable<ItemListItem>;
type TitleProps = {
    cell: ItemTableListInnerColumn;
    isActive?: boolean;
    item: Item;
    song?: QueueSong;
    title: string;
};

export function TitleColumn(cell: ItemTableListInnerColumn) {
    const item = (cell.getRowItem?.(cell.rowIndex) ??
        cell.data[cell.rowIndex]) as ItemListItem | null;
    const songColumn = songColumns.has(cell.itemType);
    const plain = cell.type === TableColumn.TITLE;
    const combined = cell.type === TableColumn.TITLE_COMBINED;
    const value = plain
        ? (item as Record<string, unknown> | undefined)?.[cell.columns[cell.columnIndex].id]
        : item?.name;
    const ready =
        item &&
        (plain
            ? typeof value === 'string'
            : 'name' in item &&
              (!combined || 'imageUrl' in item) &&
              ((combined && !songColumn) || 'artists' in item));

    if (ready) {
        return songColumn ? (
            <ActiveTitle cell={cell} item={item} title={value as string} />
        ) : (
            <TitleCell cell={cell} item={item} title={value as string} />
        );
    }
    if (!plain && songColumn && item?._itemType === LibraryItem.FOLDER) {
        return <FolderTitle cell={cell} item={item} />;
    }

    const missing = plain ? value === null : songColumn ? item === null : item?.id === null;
    return missing ? <ColumnNullFallback {...cell} /> : <ColumnSkeletonVariable {...cell} />;
}

function ActiveTitle(props: TitleProps) {
    const song = props.item as QueueSong;
    const isActive = useIsActiveRow(song.id, song._uniqueId);
    return <TitleCell {...props} isActive={isActive} song={song} />;
}

function alignmentClass(cell: ItemTableListInnerColumn) {
    const align = cell.columns[cell.columnIndex]?.align;
    return align === 'center'
        ? styles.alignCenter
        : align === 'end'
          ? styles.alignRight
          : styles.alignLeft;
}

function ArtistNames({ cell, item, song }: TitleProps) {
    const artists = song?.artists ?? ('albumArtists' in item ? item.albumArtists : undefined);
    if (!artists) return null;
    const artistName =
        song?.artistName ??
        ('albumArtist' in item && typeof item.albumArtist === 'string'
            ? item.albumArtist
            : cell.type === TableColumn.TITLE_COMBINED && 'albumArtistName' in item
              ? item.albumArtistName
              : '');
    return (
        <div className={styles.artists}>
            <JoinedArtists
                artistName={artistName}
                artists={artists}
                linkProps={{ fw: 400, isMuted: true }}
                rootTextProps={{ className: styles.artists, fw: 400, isMuted: true, size: 'xs' }}
            />
        </div>
    );
}

function FolderTitle({ cell, item }: Pick<TitleProps, 'cell' | 'item'>) {
    const active = useIsActiveRow(item.id, (item as QueueSong)._uniqueId);
    const combined = cell.type === TableColumn.TITLE_COMBINED;
    return (
        <TableColumnContainer
            className={
                combined ? styles.titleCombined : clsx(styles.titleArtist, alignmentClass(cell))
            }
            containerStyle={rowStyle(cell)}
            {...cell}
        >
            <Icon className={styles.folderIcon} icon="folder" size="2xl" />
            <Text
                className={clsx(styles.title, combined && styles.combinedTitle)}
                isNoSelect
                size="md"
                truncate={combined || undefined}
                {...titleProps(cell, item)}
                style={active ? { color: 'var(--theme-colors-primary)' } : {}}
            >
                {item.name}
            </Text>
        </TableColumnContainer>
    );
}

function rowStyle(cell: ItemTableListInnerColumn) {
    return { '--row-height': `${cell.getRowHeight(cell.rowIndex, cell)}px` } as CSSProperties;
}

function TitleCell(props: TitleProps) {
    const { cell, isActive, item, song } = props;
    if (cell.type === TableColumn.TITLE) {
        return (
            <TableColumnContainer {...cell}>
                <TitleText {...props} />
            </TableColumnContainer>
        );
    }
    const combined = cell.type === TableColumn.TITLE_COMBINED;
    const alignment = alignmentClass(cell);
    return (
        <TableColumnContainer
            {...cell}
            className={
                combined
                    ? clsx(styles.titleCombined, cell.hasAlbumGroupColumn && styles.noImage)
                    : clsx(styles.titleArtist, song && alignment)
            }
            containerStyle={rowStyle(cell)}
        >
            {combined && !cell.hasAlbumGroupColumn && (
                <TableCover cell={cell} item={item} variant={song ? 'song' : 'title'} />
            )}
            <div
                className={clsx(styles.textContainer, alignment, {
                    [styles.active]: isActive,
                    [styles.compact]: cell.size === 'compact',
                })}
            >
                <TitleText {...props} />
                <ArtistNames {...props} />
            </div>
        </TableColumnContainer>
    );
}

function titleProps(cell: ItemTableListInnerColumn, item: Item) {
    const path =
        item.id || cell.type === TableColumn.TITLE_COMBINED
            ? getTitlePath(cell.itemType, item.id)
            : null;
    return path ? { component: Link, isLink: true, state: { item }, to: path } : {};
}

function TitleText({ cell, isActive, item, song, title }: TitleProps) {
    const plain = cell.type === TableColumn.TITLE;
    const combined = cell.type === TableColumn.TITLE_COMBINED;
    const classes = plain ? plainStyles : styles;
    return (
        <Text
            className={clsx(plain ? classes.nameContainer : styles.title, {
                [classes.active]: isActive,
                [classes.compact]: cell.size === 'compact',
                [classes.large]: cell.size === 'large',
                [styles.combinedTitle]: combined,
            })}
            isNoSelect
            size={plain ? undefined : 'md'}
            truncate={combined || undefined}
            {...titleProps(cell, item)}
        >
            {(song || combined) && <OnlineSourceIconBadge item={song ?? item} />}
            <ExplicitIndicator
                explicitStatus={'explicitStatus' in item ? item.explicitStatus : null}
            />
            {title}
            {song?.trackSubtitle && cell.itemType !== LibraryItem.QUEUE_SONG && (
                <TrackSubtitle
                    activeClass={isActive ? classes.active : undefined}
                    combined={combined}
                    subtitle={song.trackSubtitle}
                />
            )}
        </Text>
    );
}

function TrackSubtitle({
    activeClass,
    combined,
    subtitle,
}: {
    activeClass?: string;
    combined: boolean;
    subtitle: string;
}) {
    const text = ` (${subtitle})`;
    return combined ? (
        <span className={clsx(styles.trackSubtitle, activeClass)}>{text}</span>
    ) : (
        <Text className={activeClass} component="span" isMuted size="sm">
            {text}
        </Text>
    );
}
