import type { ItemListItem } from '/@/renderer/components/item-list/types';

import clsx from 'clsx';
import { CSSProperties } from 'react';
import { Link } from 'react-router';

import { OnlineSourceIconBadge } from './online-source-badge';
import { TableCover } from './table-cover';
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

const songColumns = new Set([
    LibraryItem.FOLDER,
    LibraryItem.PLAYLIST_SONG,
    LibraryItem.QUEUE_SONG,
    LibraryItem.SONG,
]);

type ColumnProps = {
    cell: ItemTableListInnerColumn;
    isActive?: boolean;
    item: Item;
    song?: QueueSong;
};
type Item = NonNullable<ItemListItem>;

export function TitleCombinedColumn(cell: ItemTableListInnerColumn) {
    const item = (cell.getRowItem?.(cell.rowIndex) ??
        cell.data[cell.rowIndex]) as ItemListItem | null;
    if (songColumns.has(cell.itemType)) {
        if (item && 'name' in item && 'imageUrl' in item && 'artists' in item) {
            return <SongTitle cell={cell} item={item as QueueSong} />;
        }
        if (item?._itemType === LibraryItem.FOLDER) return <FolderTitle cell={cell} item={item} />;
    } else if (item && 'name' in item && 'imageUrl' in item) {
        return <CombinedTitle cell={cell} item={item} />;
    }
    const missing = songColumns.has(cell.itemType) ? item === null : item?.id === null;
    return missing ? <ColumnNullFallback {...cell} /> : <ColumnSkeletonVariable {...cell} />;
}

function ArtistNames({ item, song }: Pick<ColumnProps, 'item' | 'song'>) {
    const artists = song?.artists ?? ('albumArtists' in item ? item.albumArtists : undefined);
    if (!artists) return null;
    const artistName =
        song?.artistName ??
        ('albumArtist' in item && typeof item.albumArtist === 'string'
            ? item.albumArtist
            : 'albumArtistName' in item
              ? item.albumArtistName
              : '');
    return (
        <div className={styles.artists}>
            <JoinedArtists
                artistName={artistName}
                artists={artists}
                linkProps={{ fw: 400, isMuted: true }}
                rootTextProps={{ className: styles.artists, fw: 400, isMuted: true, size: 'sm' }}
            />
        </div>
    );
}

function CombinedTitle({ cell, isActive, item, song }: ColumnProps) {
    const align = cell.columns[cell.columnIndex]?.align || 'start';
    return (
        <TableColumnContainer
            {...cell}
            className={clsx(styles.titleCombined, cell.hasAlbumGroupColumn && styles.noImage)}
            containerStyle={rowStyle(cell)}
        >
            {!cell.hasAlbumGroupColumn && (
                <TableCover cell={cell} item={item} variant={song ? 'song' : 'title'} />
            )}
            <div
                className={clsx(styles.textContainer, {
                    [styles.active]: isActive,
                    [styles.alignCenter]: align === 'center',
                    [styles.alignLeft]: align === 'start',
                    [styles.alignRight]: align === 'end',
                    [styles.compact]: cell.size === 'compact',
                })}
            >
                <Text
                    className={clsx(styles.title, {
                        [styles.active]: isActive,
                        [styles.compact]: cell.size === 'compact',
                        [styles.large]: cell.size === 'large',
                    })}
                    isNoSelect
                    size="md"
                    truncate
                    {...titleProps(cell, item)}
                >
                    {song && <OnlineSourceIconBadge item={song} />}
                    <ExplicitIndicator
                        explicitStatus={'explicitStatus' in item ? item.explicitStatus : null}
                    />
                    {item.name}
                    {song?.trackSubtitle && cell.itemType !== LibraryItem.QUEUE_SONG && (
                        <span
                            className={clsx(styles.trackSubtitle, isActive && styles.active)}
                        >{` (${song.trackSubtitle})`}</span>
                    )}
                </Text>
                <ArtistNames item={item} song={song} />
            </div>
        </TableColumnContainer>
    );
}

function FolderTitle({ cell, item }: ColumnProps) {
    const active = useIsActiveRow(item.id, (item as QueueSong)._uniqueId);
    return (
        <TableColumnContainer
            className={styles.titleCombined}
            containerStyle={rowStyle(cell)}
            {...cell}
        >
            <Icon className={styles.folderIcon} icon="folder" size="2xl" />
            <Text
                className={styles.title}
                isNoSelect
                size="md"
                truncate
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

function SongTitle({ cell, item }: { cell: ItemTableListInnerColumn; item: QueueSong }) {
    const active = useIsActiveRow(item.id, item._uniqueId);
    return <CombinedTitle cell={cell} isActive={active} item={item} song={item} />;
}

function titleProps(cell: ItemTableListInnerColumn, item: Item) {
    const path = getTitlePath(cell.itemType, item.id);
    return path ? { component: Link, isLink: true, state: { item }, to: path } : {};
}
