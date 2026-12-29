import clsx from 'clsx';
import React, { CSSProperties, memo, ReactElement, ReactNode, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { CellComponentProps } from 'react-window';

import styles from './item-table-list-column.module.css';

import {
    ColumnResizeHandle,
    useColumnReorder,
} from '/@/renderer/components/item-list/column-header-controls';
import { isNavigableItemType } from '/@/renderer/components/item-list/helpers/item-list-controls';
import { useItemSelectionState } from '/@/renderer/components/item-list/helpers/item-list-state';
import { ActionsColumn } from '/@/renderer/components/item-list/item-table-list/columns/actions-column';
import { AlbumArtistsColumn } from '/@/renderer/components/item-list/item-table-list/columns/album-artists-column';
import { AlbumColumn } from '/@/renderer/components/item-list/item-table-list/columns/album-column';
import { AlbumGroupColumn } from '/@/renderer/components/item-list/item-table-list/columns/album-group-column';
import { ArtistsColumn } from '/@/renderer/components/item-list/item-table-list/columns/artists-column';
import { ComposerColumn } from '/@/renderer/components/item-list/item-table-list/columns/composer-column';
import { FavoriteColumn } from '/@/renderer/components/item-list/item-table-list/columns/favorite-column';
import { GenreBadgeColumn } from '/@/renderer/components/item-list/item-table-list/columns/genre-badge-column';
import { GenreColumn } from '/@/renderer/components/item-list/item-table-list/columns/genre-column';
import { ImageColumn } from '/@/renderer/components/item-list/item-table-list/columns/image-column';
import { OnlineActionsColumn } from '/@/renderer/components/item-list/item-table-list/columns/online-actions-column';
import { OnlineSourceColumn } from '/@/renderer/components/item-list/item-table-list/columns/online-source-column';
import { PlaylistReorderColumn } from '/@/renderer/components/item-list/item-table-list/columns/playlist-reorder-column';
import { RatingColumn } from '/@/renderer/components/item-list/item-table-list/columns/rating-column';
import { RowIndexColumn } from '/@/renderer/components/item-list/item-table-list/columns/row-index-column';
import { TitleArtistColumn } from '/@/renderer/components/item-list/item-table-list/columns/title-artist-column';
import { TitleColumn } from '/@/renderer/components/item-list/item-table-list/columns/title-column';
import { TitleCombinedColumn } from '/@/renderer/components/item-list/item-table-list/columns/title-combined-column';
import { TrackNumberColumn } from '/@/renderer/components/item-list/item-table-list/columns/track-number-column';
import { ValueColumn } from '/@/renderer/components/item-list/item-table-list/columns/value-column';
import { useItemDragDropState } from '/@/renderer/components/item-list/item-table-list/hooks/use-item-drag-drop-state';
import {
    TableItemProps,
    TableItemSize,
} from '/@/renderer/components/item-list/item-table-list/item-table-list';
import { useItemTableListColumnResizeLive } from '/@/renderer/components/item-list/item-table-list/item-table-list-context';
import { ItemControls, ItemListItem } from '/@/renderer/components/item-list/types';
import { Flex } from '/@/shared/components/flex/flex';
import { Icon } from '/@/shared/components/icon/icon';
import { Skeleton } from '/@/shared/components/skeleton/skeleton';
import { Text } from '/@/shared/components/text/text';
import { useDoubleClick } from '/@/shared/hooks/use-double-click';
import { useMergedRef } from '/@/shared/hooks/use-merged-ref';
import { LibraryItem } from '/@/shared/types/domain-types';
import { TableColumn } from '/@/shared/types/types';

export interface ItemTableListColumn extends CellComponentProps<TableItemProps> {
    columnType?: TableColumn;
}

export interface ItemTableListInnerColumn extends ItemTableListColumn {
    controls: ItemControls;
    dragRef?: null | React.Ref<HTMLDivElement>;
    isDraggedOver?: 'bottom' | 'top' | null;
    isDragging?: boolean;
    type: TableColumn;
}

const ItemTableListColumnBase = (props: ItemTableListColumn) => {
    const type = props.columnType ?? (props.columns[props.columnIndex].id as TableColumn);

    const isHeaderEnabled = !!props.enableHeader;
    const isDataRow = isHeaderEnabled ? props.rowIndex > 0 : true;
    const item = isDataRow
        ? (props.getRowItem?.(props.rowIndex) ?? props.data[props.rowIndex])
        : null;
    const shouldEnableDrag = !!props.enableDrag && isDataRow && !!item;
    const itemType = (item as unknown as { _itemType?: LibraryItem })?._itemType || props.itemType;

    // Check if this row should render a group header (must be before conditional returns)
    // Group headers need to be rendered consistently across all grids (pinned left, main, pinned right)
    // to maintain proper styling and row heights
    let groupHeader: 'GROUP_HEADER' | null | ReactElement = null;
    let groupCellClassName: string | undefined;
    let groupHideRowBorder = false;
    if (props.groups && isDataRow && props.groups.length > 0) {
        const groupInfo = props.groupHeaderInfoByRowIndex?.get(props.rowIndex);
        const group = groupInfo ? props.groups[groupInfo.groupIndex] : undefined;

        if (groupInfo && group) {
            // Determine where to render the group header content:
            // - If pinned left columns exist, render in the first pinned left column
            // - Otherwise, render in the first column of the main grid
            const hasPinnedLeftColumns = (props.pinnedLeftColumnCount || 0) > 0;
            const isFirstPinnedLeftColumn = props.columnIndex === 0 && hasPinnedLeftColumns;
            const isMainGridFirstColumn =
                !hasPinnedLeftColumns &&
                (props.columnIndex === (props.pinnedLeftColumnCount || 0) ||
                    (props.columnIndex === 0 && (props.pinnedLeftColumnCount || 0) === 0));

            groupCellClassName = group.cellClassName;
            groupHideRowBorder = !!group.hideRowBorder;

            // Render group header content in the first pinned left column (if exists) or first main grid column
            if (isFirstPinnedLeftColumn || isMainGridFirstColumn) {
                groupHeader = group.render({
                    data: props.getGroupRenderData?.() ?? [],
                    groupIndex: groupInfo.groupIndex,
                    index: props.rowIndex,
                    internalState: props.internalState,
                    startDataIndex: groupInfo.startDataIndex,
                });
            } else {
                // For other columns, mark as group header row for styled rendering
                groupHeader = 'GROUP_HEADER';
            }
        }
    }

    const { dragRef, isDraggedOver, isDragging } = useItemDragDropState({
        enableDrag: !!props.enableDrag,
        internalState: props.internalState,
        isDataRow,
        item,
        itemType: props.itemType,
        playerContext: props.playerContext,
        playlistId: props.playlistId,
    });

    const controls = props.controls;

    const dragProps = {
        dragRef: shouldEnableDrag ? dragRef : null,
        isDraggedOver: isDraggedOver === 'top' || isDraggedOver === 'bottom' ? isDraggedOver : null,
        isDragging,
    };

    if (isHeaderEnabled && props.rowIndex === 0) {
        return <TableColumnHeaderContainer {...props} controls={controls} type={type} />;
    }

    // Render group header if this row should have one
    if (groupHeader) {
        const groupHeaderCellClass = clsx(styles.groupHeaderCell, groupCellClassName, {
            [styles.withHorizontalBorder]: !!props.enableHorizontalBorders && !groupHideRowBorder,
        });

        if (groupHeader === 'GROUP_HEADER') {
            // For non-first columns (pinned left, other main columns, pinned right),
            // render a styled cell that matches the group header styling
            // This ensures consistent row heights and styling across all grids
            return <div className={groupHeaderCellClass} style={{ ...props.style }} />;
        }

        const pinnedLeftWidth =
            props.pinnedLeftColumnWidths?.reduce((sum, width) => sum + width, 0) || 0;

        // Determine if we're rendering in the first pinned left column
        const isFirstPinnedLeftColumn =
            props.columnIndex === 0 && (props.pinnedLeftColumnCount || 0) > 0;

        const totalTableWidth = totalTableWidthOf(props);

        // Only the content stretches across the full table width; the cell keeps its
        // own column width so its border lines up with the sibling cells instead of
        // painting over them (the border color is translucent, so an overlap reads
        // as a darker line). Content is offset left to cover any pinned columns.
        return (
            <div className={groupHeaderCellClass} style={{ ...props.style, zIndex: 1 }}>
                <div
                    className={styles.groupHeaderContent}
                    style={{
                        left: isFirstPinnedLeftColumn ? 0 : -pinnedLeftWidth,
                        width: totalTableWidth,
                    }}
                >
                    {groupHeader}
                </div>
            </div>
        );
    }

    if (type === TableColumn.LAYOUT_FILL) {
        return (
            <TableColumnContainer {...props} {...dragProps} controls={controls} type={type}>
                {null}
            </TableColumnContainer>
        );
    }

    if (itemType === LibraryItem.FOLDER && !folderColumns.has(type)) {
        return <ColumnNullFallback {...props} {...dragProps} controls={controls} type={type} />;
    }
    if (type === TableColumn.PLAYLIST_REORDER) {
        return <PlaylistReorderColumn {...props} controls={controls} type={type} />;
    }
    return renderColumn({ ...props, ...dragProps, controls, type });
};

const NO_HORIZONTAL_PADDING_COLUMNS = new Set([
    TableColumn.ACTIONS,
    TableColumn.USER_FAVORITE,
    TableColumn.USER_RATING,
]);

const isNoHorizontalPaddingColumn = (columnId: TableColumn) =>
    NO_HORIZONTAL_PADDING_COLUMNS.has(columnId);

const folderColumns = new Set([
    TableColumn.ACTIONS,
    TableColumn.IMAGE,
    TableColumn.ROW_INDEX,
    TableColumn.TITLE,
    TableColumn.TITLE_ARTIST,
    TableColumn.TITLE_COMBINED,
]);

// Resolve on render: column components also import the shared cell wrappers.
function renderColumn(props: ItemTableListInnerColumn) {
    switch (props.type) {
        case TableColumn.ACTIONS:
            return <ActionsColumn {...props} />;
        case TableColumn.ALBUM:
            return <AlbumColumn {...props} />;
        case TableColumn.ALBUM_ARTIST:
            return <AlbumArtistsColumn {...props} />;
        case TableColumn.ALBUM_GROUP:
            return <AlbumGroupColumn {...props} />;
        case TableColumn.ARTIST:
            return <ArtistsColumn {...props} />;
        case TableColumn.COMPOSER:
            return <ComposerColumn {...props} />;
        case TableColumn.GENRE:
            return <GenreColumn {...props} />;
        case TableColumn.GENRE_BADGE:
            return <GenreBadgeColumn {...props} />;
        case TableColumn.IMAGE:
            return <ImageColumn {...props} />;
        case TableColumn.ONLINE_ACTIONS:
            return <OnlineActionsColumn {...props} />;
        case TableColumn.ONLINE_SOURCE:
            return <OnlineSourceColumn {...props} />;
        case TableColumn.ROW_INDEX:
            return <RowIndexColumn {...props} />;
        case TableColumn.SKIP:
            return <ActionsColumn {...props} />;
        case TableColumn.TITLE:
            return <TitleColumn {...props} />;
        case TableColumn.TITLE_ARTIST:
            return <TitleArtistColumn {...props} />;
        case TableColumn.TITLE_COMBINED:
            return <TitleCombinedColumn {...props} />;
        case TableColumn.TRACK_NUMBER:
            return <TrackNumberColumn {...props} />;
        case TableColumn.USER_FAVORITE:
            return <FavoriteColumn {...props} />;
        case TableColumn.USER_RATING:
            return <RatingColumn {...props} />;
        default:
            return <ValueColumn {...props} />;
    }
}

export const ItemTableListColumn = memo(ItemTableListColumnBase, (prevProps, nextProps) => {
    const prevItem = prevProps.getRowItem?.(prevProps.rowIndex);
    const nextItem = nextProps.getRowItem?.(nextProps.rowIndex);

    return (
        prevProps.rowIndex === nextProps.rowIndex &&
        prevProps.columnIndex === nextProps.columnIndex &&
        prevProps.data === nextProps.data &&
        prevProps.dataCount === nextProps.dataCount &&
        prevProps.dataVersion === nextProps.dataVersion &&
        prevProps.columns === nextProps.columns &&
        prevProps.style === nextProps.style &&
        prevProps.columnType === nextProps.columnType &&
        prevProps.itemType === nextProps.itemType &&
        prevProps.enableHeader === nextProps.enableHeader &&
        prevProps.enableDrag === nextProps.enableDrag &&
        prevProps.groups === nextProps.groups &&
        prevProps.groupHeaderInfoByRowIndex === nextProps.groupHeaderInfoByRowIndex &&
        prevProps.pinnedLeftColumnCount === nextProps.pinnedLeftColumnCount &&
        prevProps.pinnedLeftColumnWidths === nextProps.pinnedLeftColumnWidths &&
        prevProps.pinnedRightColumnWidths === nextProps.pinnedRightColumnWidths &&
        prevProps.calculatedColumnWidths === nextProps.calculatedColumnWidths &&
        prevProps.size === nextProps.size &&
        prevProps.enableAlternateRowColors === nextProps.enableAlternateRowColors &&
        prevProps.enableHorizontalBorders === nextProps.enableHorizontalBorders &&
        prevProps.enableVerticalBorders === nextProps.enableVerticalBorders &&
        prevProps.enableRowHoverHighlight === nextProps.enableRowHoverHighlight &&
        prevProps.enableSelection === nextProps.enableSelection &&
        prevProps.enableColumnResize === nextProps.enableColumnResize &&
        prevProps.enableColumnReorder === nextProps.enableColumnReorder &&
        prevProps.cellPadding === nextProps.cellPadding &&
        prevProps.playlistId === nextProps.playlistId &&
        prevItem === nextItem
    );
});

const NonMutedColumns = [TableColumn.TITLE, TableColumn.TITLE_ARTIST, TableColumn.TITLE_COMBINED];

/**
 * Stable content-height estimate for album-group info (title + metadata + controls).
 * Used by the virtualizer before a group header mounts/measures, so scrolling in
 * new groups does not jump when measured height is written later.
 * Keep in sync with album-group-header styles (title line-clamp, metadata xs, controls).
 */
export function estimateAlbumGroupContentHeight({
    metadataRowCount,
    showControls,
}: {
    metadataRowCount: number;
    showControls: boolean;
}): number {
    // Prefer a single title line for the pre-measure floor. Wrapped titles are
    // picked up by the measured content height after mount.
    const TITLE_LINE_HEIGHT = 20;
    const METADATA_LINE_HEIGHT = 18;
    const CONTROLS_HEIGHT = 38;

    return (
        TITLE_LINE_HEIGHT +
        Math.max(0, metadataRowCount) * METADATA_LINE_HEIGHT +
        (showControls ? CONTROLS_HEIGHT : 0)
    );
}

/** Stable key for album-group content heights (survives row moves; not row index). */
export function getAlbumGroupHeightKey(item: unknown, groupRowCount?: number): string | undefined {
    if (!item || typeof item !== 'object') return undefined;

    let itemKey: string | undefined;
    if ('_uniqueId' in item && typeof (item as { _uniqueId?: unknown })._uniqueId === 'string') {
        itemKey = (item as { _uniqueId: string })._uniqueId;
    } else if ('id' in item && typeof (item as { id?: unknown }).id === 'string') {
        itemKey = (item as { id: string }).id;
    }

    if (!itemKey) return undefined;
    if (groupRowCount === undefined) return itemKey;
    return `${itemKey}:${groupRowCount}`;
}

// Counts how many consecutive rows belong to the same album group as `rowIndex`.
export function getAlbumGroupRowCount(
    rowIndex: number,
    getRowItem: ((index: number) => unknown) | undefined,
    enableHeader: boolean | undefined,
    dataLength: number,
): number {
    const item = getRowItem?.(rowIndex) as null | undefined | { album?: string };
    if (!item?.album) return 1;

    const firstDataRow = enableHeader ? 1 : 0;
    const maxRow = enableHeader ? dataLength + 1 : dataLength;

    let start = rowIndex;
    while (start > firstDataRow) {
        const prevItem = getRowItem?.(start - 1) as null | undefined | { album?: string };
        if (!prevItem || prevItem.album !== item.album) break;
        start--;
    }

    let end = rowIndex;
    while (end + 1 < maxRow) {
        const nextItem = getRowItem?.(end + 1) as null | undefined | { album?: string };
        if (!nextItem || nextItem.album !== item.album) break;
        end++;
    }

    return end - start + 1;
}

export const ALBUM_GROUP_STACK_GAP = 8;
export const ALBUM_GROUP_CELL_PADDING = 8;

interface CellProps extends ItemTableListInnerColumn {
    children: React.ReactNode;
    className?: string;
}

export function getAlbumGroupSpanHeight(
    groupRowCount: number,
    baseHeight: number,
    albumGroupImageSize: number,
    contentHeight = 0,
    options?: { isVertical?: boolean },
): number {
    const rowSpanHeight = groupRowCount * baseHeight;
    const isVertical = options?.isVertical ?? false;
    const paddingY = ALBUM_GROUP_CELL_PADDING * 2;

    if (isVertical) {
        const imageSize = albumGroupImageSize > 0 ? albumGroupImageSize : 96;
        return Math.max(
            rowSpanHeight,
            imageSize + ALBUM_GROUP_STACK_GAP + contentHeight + paddingY,
        );
    }

    const imageSpanHeight =
        albumGroupImageSize > 0
            ? Math.max(albumGroupImageSize + paddingY, rowSpanHeight)
            : rowSpanHeight;

    return Math.max(imageSpanHeight, contentHeight > 0 ? contentHeight + paddingY : 0);
}

export function getAlbumGroupStartRowIndex(
    rowIndex: number,
    getRowItem: ((index: number) => unknown) | undefined,
    enableHeader: boolean | undefined,
): number {
    const item = getRowItem?.(rowIndex) as null | undefined | { album?: string };
    if (!item?.album) return rowIndex;

    const firstDataRow = enableHeader ? 1 : 0;
    let start = rowIndex;
    while (start > firstDataRow) {
        const prevItem = getRowItem?.(start - 1) as null | undefined | { album?: string };
        if (!prevItem || prevItem.album !== item.album) break;
        start--;
    }

    return start;
}

export function isAlbumGroupingActive(columns: { id: string; isEnabled?: boolean }[]): boolean {
    return columns.some((col) => col.id === TableColumn.ALBUM_GROUP && col.isEnabled);
}

export function isLastInAlbumGroup(
    rowIndex: number,
    getRowItem: ((index: number) => unknown) | undefined,
    enableHeader: boolean | undefined,
    dataLength: number,
): boolean {
    const item = getRowItem?.(rowIndex) as null | undefined | { album?: string };
    if (!item?.album) return true;

    const nextRowIndex = rowIndex + 1;
    const maxRow = enableHeader ? dataLength + 1 : dataLength;
    if (nextRowIndex >= maxRow) return true;

    const nextItem = getRowItem?.(nextRowIndex) as null | undefined | { album?: string };
    return !nextItem || nextItem.album !== item.album;
}

function baseRowHeightForSize(size: ItemTableListColumn['size']): number {
    if (size === 'compact') return TableItemSize.COMPACT;
    if (size === 'large') return TableItemSize.LARGE;
    return TableItemSize.DEFAULT;
}

// Wraps a clamped cell with the spacer that fills the reserved (grown) height
// below it. The spacer carries the group's bottom/right borders so they align
// across all columns.
function ClampedCell({
    cell,
    clampHeight,
    outerStyle,
    showHorizontalBorder,
    showVerticalBorder,
}: {
    cell: ReactElement;
    clampHeight: null | number;
    outerStyle?: CSSProperties;
    showHorizontalBorder: boolean;
    showVerticalBorder: boolean;
}): ReactElement {
    const grownHeight = typeof outerStyle?.height === 'number' ? outerStyle.height : 0;
    const spacerHeight = clampHeight !== null ? grownHeight - clampHeight : 0;

    if (clampHeight === null || spacerHeight <= 0) return cell;

    return (
        <div style={outerStyle}>
            {cell}
            <div
                aria-hidden
                style={{
                    borderBottom: showHorizontalBorder
                        ? '1px solid var(--theme-colors-border)'
                        : undefined,
                    borderRight: showVerticalBorder
                        ? '1px solid var(--theme-colors-border)'
                        : undefined,
                    height: spacerHeight,
                }}
            />
        </div>
    );
}

// When an enlarged album image extends past the album group's combined row
// height, the last row of the group is grown (in getRowHeight) to reserve the
// leftover space. This returns the standard (un-grown) height to clamp that
// row's non-album cells to, so the track content + hover/selection stay at
// standard height and the reserved space below is left empty (uniform
// background) for the overflowing album image.
function getAlbumGroupClampHeight(props: ItemTableListInnerColumn): null | number {
    if (props.type === TableColumn.ALBUM_GROUP) return null;
    if (!isAlbumGroupingActive(props.columns)) return null;

    const isDataRow = props.enableHeader ? props.rowIndex > 0 : true;
    if (!isDataRow) return null;

    const item = props.getRowItem?.(props.rowIndex) as null | undefined | { album?: string };
    if (!item?.album) return null;

    const rowDataLength = props.dataCount ?? props.data.length;
    if (!isLastInAlbumGroup(props.rowIndex, props.getRowItem, props.enableHeader, rowDataLength)) {
        return null;
    }

    const albumImageSize = props.albumGroupImageSize ?? 0;
    const isVertical = props.albumGroupVerticalLayout ?? false;
    const baseHeight = baseRowHeightForSize(props.size);
    const groupRowCount = getAlbumGroupRowCount(
        props.rowIndex,
        props.getRowItem,
        props.enableHeader,
        rowDataLength,
    );
    const groupStartRowIndex = getAlbumGroupStartRowIndex(
        props.rowIndex,
        props.getRowItem,
        props.enableHeader,
    );
    const groupStartItem = props.getRowItem?.(groupStartRowIndex);
    const groupHeightKey = getAlbumGroupHeightKey(groupStartItem, groupRowCount);
    const measuredContentHeight = groupHeightKey
        ? props.albumGroupContentHeights?.get(groupHeightKey)
        : undefined;
    // Prefer measured info height once available. The controls row keeps a
    // min-height placeholder while the album query loads, so early measures
    // already reserve favorites/ratings space.
    const contentHeight = measuredContentHeight ?? props.estimatedAlbumGroupContentHeight ?? 0;
    const totalGroupHeight = getAlbumGroupSpanHeight(
        groupRowCount,
        baseHeight,
        albumImageSize,
        contentHeight,
        { isVertical },
    );

    // Only clamp when the row was actually grown to fit the image or wrapped text.
    if (totalGroupHeight <= groupRowCount * baseHeight) return null;

    return baseHeight;
}

function showHorizontalBorderFor(props: ItemTableListInnerColumn, isLastRow: boolean): boolean {
    if (!props.enableHorizontalBorders || props.rowIndex <= 0) {
        return false;
    }
    const nextGroupInfo = props.groupHeaderInfoByRowIndex?.get(props.rowIndex + 1);
    if (
        !isAlbumGroupingActive(props.columns) &&
        nextGroupInfo &&
        props.groups?.[nextGroupInfo.groupIndex]?.hideRowBorder
    ) {
        return false;
    }
    // Album group uses group top/bottom edges only (no mid-group lines that would
    // cut through artwork). Other columns keep per-row borders.
    if (props.type === TableColumn.ALBUM_GROUP) {
        return isLastInAlbumGroup(
            props.rowIndex,
            props.getRowItem,
            !!props.enableHeader,
            props.dataCount ?? props.data.length,
        );
    }
    return props.rowIndex === 1 || !isLastRow;
}

function totalTableWidthOf(props: ItemTableListColumn) {
    return (
        (props.calculatedColumnWidths?.reduce((sum, width) => sum + width, 0) ?? 0) +
        (props.pinnedLeftColumnWidths?.reduce((sum, width) => sum + width, 0) ?? 0) +
        (props.pinnedRightColumnWidths?.reduce((sum, width) => sum + width, 0) ?? 0)
    );
}

export const TableColumnTextContainer = ({
    children,
    className,
    containerClassName,
    ...props
}: CellProps & { containerClassName?: string }) => (
    <TableCell {...props} className={containerClassName} textOnly>
        <Text
            className={clsx(styles.content, className, {
                [styles.compact]: props.size === 'compact',
                [styles.large]: props.size === 'large',
            })}
            isMuted={!NonMutedColumns.includes(props.type)}
            isNoSelect
        >
            {children}
        </Text>
    </TableCell>
);

export const TableColumnContainer = (props: CellProps & { containerStyle?: CSSProperties }) => (
    <TableCell {...props} />
);

const TableCell = (props: CellProps & { containerStyle?: CSSProperties; textOnly?: boolean }) => {
    const albumGroup = !props.textOnly && props.type === TableColumn.ALBUM_GROUP;
    const containerRef = useRef<HTMLDivElement>(null);
    const isDataRow = props.enableHeader ? props.rowIndex > 0 : true;
    const dataIndex = props.enableHeader ? props.rowIndex - 1 : props.rowIndex;
    const item = isDataRow
        ? (props.getRowItem?.(props.rowIndex) ?? props.data[props.rowIndex])
        : null;
    const itemRowId =
        item && typeof item === 'object' && 'id' in item
            ? props.internalState.extractRowId(item)
            : undefined;
    const isSelected = useItemSelectionState(props.internalState, itemRowId || undefined);
    const clampHeight = getAlbumGroupClampHeight(props);

    const isDragging = props.isDragging ?? false;
    const mergedRef = useMergedRef(containerRef, props.dragRef ?? null);

    const isLastColumn = props.columnIndex === props.columns.length - 1;
    const rowDataLength = props.dataCount ?? props.data.length;
    const isLastRow =
        isDataRow &&
        (props.enableHeader
            ? props.rowIndex === rowDataLength
            : props.rowIndex === rowDataLength - 1);

    // Apply dragged over state to all cells in the row so border can span entire row
    useEffect(() => {
        if (!isDataRow || !containerRef.current) return;
        const rowKey = `${props.tableId}-${props.rowIndex}`;
        const edge =
            props.isDraggedOver === 'top' || props.isDraggedOver === 'bottom'
                ? props.isDraggedOver
                : null;

        containerRef.current.dispatchEvent(
            new CustomEvent('itl:row-drag-over', {
                bubbles: true,
                detail: { edge, rowKey },
            }),
        );
    }, [isDataRow, props.isDraggedOver, props.rowIndex, props.tableId]);

    const dispatch = (
        name: 'onClick' | 'onDoubleClick' | 'onMore',
        event: React.MouseEvent<HTMLDivElement>,
    ) => {
        if (!isDataRow || !item) return;
        if (name === 'onMore') event.preventDefault();
        const rowId = props.internalState.extractRowId(item);
        props.controls[name]?.({
            event,
            index: rowId ? props.internalState.findItemIndex(rowId) : -1,
            internalState: props.internalState,
            item: item as ItemListItem,
            itemType: props.itemType,
        });
    };
    const handleClick = useDoubleClick({
        onDoubleClick: (event) => dispatch('onDoubleClick', event),
        onSingleClick: (event) => {
            if (
                !props.enableSelection ||
                (event.target as HTMLElement).closest(
                    'button, a, input, select, textarea, [role="button"]',
                )
            )
                return;
            dispatch('onClick', event);
        },
    });
    const showHorizontalBorder = showHorizontalBorderFor(props, isLastRow);
    const showVerticalBorder =
        !!props.enableVerticalBorders && !isLastColumn && props.type !== TableColumn.ALBUM_GROUP;

    const cell = (
        <div
            className={clsx(styles.container, props.className, {
                [styles.alternateRowEven]:
                    props.enableAlternateRowColors && isDataRow && dataIndex % 2 === 0,
                [styles.alternateRowOdd]:
                    props.enableAlternateRowColors && isDataRow && dataIndex % 2 === 1,
                [styles.center]: props.columns[props.columnIndex].align === 'center',
                [styles.clickableRow]:
                    isDataRow && Boolean(item) && isNavigableItemType(props.itemType),
                [styles.compact]: props.size === 'compact',
                [styles.dataRow]: isDataRow,
                [styles.dragging]: isDataRow && isDragging,
                [styles.large]: props.size === 'large',
                [styles.left]: props.columns[props.columnIndex].align === 'start',
                [styles.noHorizontalPadding]: isNoHorizontalPaddingColumn(props.type),
                [styles.noVerticalPadding]: albumGroup && (props.albumGroupImageSize ?? 0) > 0,
                [styles.paddingLg]: props.cellPadding === 'lg',
                [styles.paddingMd]: props.cellPadding === 'md',
                [styles.paddingSm]: props.cellPadding === 'sm',
                [styles.paddingXl]: props.cellPadding === 'xl',
                [styles.paddingXs]: props.cellPadding === 'xs',
                [styles.right]: props.columns[props.columnIndex].align === 'end',
                [styles.rowHoverHighlightEnabled]:
                    isDataRow && props.enableRowHoverHighlight && !albumGroup,
                [styles.rowSelected]: isDataRow && isSelected && !albumGroup,
                // When clamped, the bottom border is drawn on the spacer below instead.
                [styles.withHorizontalBorder]: showHorizontalBorder && clampHeight === null,
                [styles.withVerticalBorder]: showVerticalBorder,
            })}
            data-exclude-row-drag-border={albumGroup || undefined}
            data-row-index={isDataRow ? `${props.tableId}-${props.rowIndex}` : undefined}
            onClick={handleClick}
            onContextMenu={(event) => dispatch('onMore', event)}
            ref={mergedRef}
            style={
                clampHeight !== null
                    ? { ...props.containerStyle, height: clampHeight }
                    : { ...props.containerStyle, ...props.style }
            }
        >
            {props.children}
        </div>
    );

    return (
        <ClampedCell
            cell={cell}
            clampHeight={clampHeight}
            outerStyle={props.style}
            showHorizontalBorder={showHorizontalBorder}
            showVerticalBorder={showVerticalBorder}
        />
    );
};

export const TableColumnHeaderContainer = (
    props: ItemTableListColumn & {
        className?: string;
        containerClassName?: string;
        controls: ItemControls;
        type: TableColumn;
    },
) => {
    const { t } = useTranslation();
    const columnConfig = props.columns[props.columnIndex];
    // Use the actual rendered width from style if available, otherwise fall back to config width
    const currentWidth = (props.style?.width as number | undefined) || columnConfig.width;

    const live = useItemTableListColumnResizeLive();
    const { containerRef, isDraggedOver, isDragging } = useColumnReorder(
        props.type,
        props.tableId,
        !!props.enableColumnReorder && props.type !== TableColumn.LAYOUT_FILL,
        props.controls.onColumnReordered,
    );

    return (
        <Flex
            className={clsx(styles.container, styles.headerContainer, props.containerClassName, {
                [styles.headerDraggedOverLeft]: isDraggedOver === 'left',
                [styles.headerDraggedOverRight]: isDraggedOver === 'right',
                [styles.headerDragging]: isDragging,
                [styles.noHorizontalPadding]: isNoHorizontalPaddingColumn(props.type),
                [styles.paddingLg]: props.cellPadding === 'lg',
                [styles.paddingMd]: props.cellPadding === 'md',
                [styles.paddingSm]: props.cellPadding === 'sm',
                [styles.paddingXl]: props.cellPadding === 'xl',
                [styles.paddingXs]: props.cellPadding === 'xs',
            })}
            ref={containerRef}
            style={props.style}
        >
            <Text
                className={clsx(styles.headerContent, props.className, {
                    [styles.center]: props.columns[props.columnIndex].align === 'center',
                    [styles.left]: props.columns[props.columnIndex].align === 'start',
                    [styles.right]: props.columns[props.columnIndex].align === 'end',
                })}
                isNoSelect
            >
                {getTableColumnHeaderLabel(props.type, t)}
            </Text>
            {props.enableColumnResize && (
                <ColumnResizeHandle
                    columnId={props.type}
                    columnIndex={props.columnIndex}
                    disabled={!!columnConfig.autoSize}
                    initialWidth={currentWidth}
                    live={live}
                    onResize={props.controls.onColumnResized}
                    styles={styles}
                />
            )}
        </Flex>
    );
};

type TranslateFn = ReturnType<typeof useTranslation>['t'];

const headerLabels: Partial<Record<TableColumn, string>> = {
    [TableColumn.ALBUM]: 'table.column.album',
    [TableColumn.ALBUM_ARTIST]: 'table.column.albumArtist',
    [TableColumn.ALBUM_COUNT]: 'table.column.albumCount',
    [TableColumn.ARTIST]: 'table.column.artist',
    [TableColumn.BIOGRAPHY]: 'table.column.biography',
    [TableColumn.BIT_DEPTH]: 'table.column.bitDepth',
    [TableColumn.BIT_RATE]: 'table.column.bitrate',
    [TableColumn.BPM]: 'table.column.bpm',
    [TableColumn.CHANNELS]: 'table.column.channels',
    [TableColumn.CODEC]: 'table.column.codec',
    [TableColumn.COMMENT]: 'table.column.comment',
    [TableColumn.COMPOSER]: 'table.config.label.composer',
    [TableColumn.DATE]: 'table.column.date',
    [TableColumn.DATE_ADDED]: 'table.column.dateAdded',
    [TableColumn.GENRE]: 'table.column.genre',
    [TableColumn.GENRE_BADGE]: 'table.column.genre',
    [TableColumn.LAST_PLAYED]: 'table.column.lastPlayed',
    [TableColumn.OWNER]: 'table.column.owner',
    [TableColumn.PATH]: 'table.column.path',
    [TableColumn.PLAY_COUNT]: 'table.column.playCount',
    [TableColumn.RELEASE_DATE]: 'table.column.releaseDate',
    [TableColumn.RELEASE_YEAR]: 'table.column.releaseYear',
    [TableColumn.SAMPLE_RATE]: 'table.column.sampleRate',
    [TableColumn.SIZE]: 'table.column.size',
    [TableColumn.SONG_COUNT]: 'table.column.songCount',
    [TableColumn.TITLE]: 'table.column.title',
    [TableColumn.TITLE_ARTIST]: 'table.column.title',
    [TableColumn.TITLE_COMBINED]: 'table.column.title',
    [TableColumn.YEAR]: 'table.column.year',
};

const headerIcons: Partial<Record<TableColumn, React.ComponentProps<typeof Icon>['icon']>> = {
    [TableColumn.ACTIONS]: 'ellipsisHorizontal',
    [TableColumn.DISC_NUMBER]: 'disc',
    [TableColumn.DURATION]: 'duration',
    [TableColumn.PLAYLIST_REORDER]: 'dragVertical',
    [TableColumn.ROW_INDEX]: 'hash',
    [TableColumn.TRACK_NUMBER]: 'itemSong',
    [TableColumn.USER_FAVORITE]: 'favorite',
    [TableColumn.USER_RATING]: 'star',
};

export const getTableColumnHeaderLabel = (type: TableColumn, t: TranslateFn): ReactNode => {
    if (type === TableColumn.ID) return 'ID';
    if (type === TableColumn.ONLINE_SOURCE)
        return t('setting.onlineSearch.sourceColumn', {
            defaultValue: 'Source',
            postProcess: 'upperCase',
        });
    const icon = headerIcons[type];
    if (icon)
        return (
            <Flex className={styles.headerIconWrapper}>
                <Icon fill={type === TableColumn.ACTIONS ? 'default' : undefined} icon={icon} />
            </Flex>
        );
    const label = headerLabels[type];
    return label ? t(label, { postProcess: 'upperCase' }) : '';
};

export const ColumnNullFallback = (props: ItemTableListInnerColumn) => {
    return <TableColumnTextContainer {...props}>&nbsp;</TableColumnTextContainer>;
};

export const ColumnSkeletonVariable = (props: ItemTableListInnerColumn) => {
    return (
        <TableColumnContainer {...props}>
            <Skeleton height="1rem" width={`${props.rowIndex % 2 === 0 ? '80%' : '60%'}`} />
        </TableColumnContainer>
    );
};

export const ColumnSkeletonFixed = (props: ItemTableListInnerColumn) => {
    return (
        <TableColumnContainer {...props}>
            <Skeleton height="1rem" width="80%" />
        </TableColumnContainer>
    );
};
