import clsx from 'clsx';
import { motion } from 'motion/react';
import { useOverlayScrollbars } from 'overlayscrollbars-react';
import React, {
    CSSProperties,
    memo,
    ReactNode,
    Ref,
    RefObject,
    useCallback,
    useEffect,
    useImperativeHandle,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import AutoSizer from 'react-virtualized-auto-sizer';
import { List, ListImperativeAPI, RowComponentProps } from 'react-window';

import styles from './item-grid-list.module.css';

const NOOP = () => {};

import {
    getDataRowsCount,
    ItemCard,
    ItemCardProps,
} from '/@/renderer/components/item-card/item-card';
import { createExtractRowId } from '/@/renderer/components/item-list/helpers/extract-row-id';
import { useDefaultItemListControls } from '/@/renderer/components/item-list/helpers/item-list-controls';
import {
    ItemListStateActions,
    ItemListStateItemWithRequiredProperties,
    useItemListState,
} from '/@/renderer/components/item-list/helpers/item-list-state';
import { useListHotkeys } from '/@/renderer/components/item-list/helpers/use-list-hotkeys';
import { ItemControls, ItemListHandle } from '/@/renderer/components/item-list/types';
import { preloadItemImages } from '/@/renderer/utils/cover-preloader';
import { animationProps } from '/@/shared/components/animations/animation-props';
import { useElementSize } from '/@/shared/hooks/use-element-size';
import { useFocusWithin } from '/@/shared/hooks/use-focus-within';
import { useMergedRef } from '/@/shared/hooks/use-merged-ref';
import { LibraryItem } from '/@/shared/types/domain-types';

interface VirtualizedGridListProps {
    _tableMetaVersion: number; // Used to trigger rerenders via React.memo comparison
    controls: ItemControls;
    currentPage?: number;
    dataVersion?: number;
    enableDrag?: boolean;
    enableExpansion: boolean;
    enableMultiSelect: boolean;
    enableSelection: boolean;
    gap: 'lg' | 'md' | 'sm' | 'xl' | 'xs';
    getItem?: (index: number) => ItemCardProps['data'];
    height: number;
    initialTop?: ItemGridListProps['initialTop'];
    internalState: ItemListStateActions;
    itemCount: number;
    itemType: LibraryItem;
    onRangeChanged?: ItemGridListProps['onRangeChanged'];
    onScroll?: ItemGridListProps['onScroll'];
    onScrollEnd?: ItemGridListProps['onScrollEnd'];
    onViewport: (element: HTMLDivElement | null) => void;
    rows?: ItemCardProps['rows'];
    size?: 'compact' | 'default' | 'large';
    tableMetaRef: RefObject<null | {
        columnCount: number;
        itemHeight: number;
        rowCount: number;
    }>;
    width: number;
}

const VirtualizedGridList = React.memo(
    ({
        controls,
        currentPage,
        dataVersion,
        enableDrag,
        enableExpansion,
        enableMultiSelect,
        enableSelection,
        gap,
        getItem,
        height,
        initialTop,
        internalState,
        itemCount,
        itemType,
        onRangeChanged,
        onScroll,
        onScrollEnd,
        onViewport,
        rows,
        size,
        tableMetaRef,
        width,
    }: VirtualizedGridListProps) => {
        const tableMeta = tableMetaRef.current;
        const scrollEndTimeoutRef = useRef<NodeJS.Timeout | null>(null);
        const lookaheadTimerRef = useRef<NodeJS.Timeout | null>(null);
        const previousOffset = useRef<null | number>(null);
        const attachList = useCallback(
            (list: ListImperativeAPI | null) => {
                onViewport(list?.element ?? null);
            },
            [onViewport],
        );

        const itemData: GridItemProps = useMemo(() => {
            return {
                columns: tableMeta?.columnCount || 0,
                controls,
                dataVersion,
                enableDrag,
                enableExpansion,
                enableMultiSelect,
                enableSelection,
                gap,
                getItem,
                internalState,
                itemCount,
                itemType,
                rows,
                size,
                tableMeta,
            };
        }, [
            tableMeta,
            controls,
            rows,
            getItem,
            itemCount,
            dataVersion,
            enableDrag,
            enableExpansion,
            enableMultiSelect,
            enableSelection,
            gap,
            internalState,
            itemType,
            size,
        ]);

        const handleOnScroll = ({ currentTarget }: React.UIEvent<HTMLDivElement>) => {
            const { clientHeight, scrollHeight, scrollTop } = currentTarget;
            const offset = Math.max(0, Math.min(scrollTop, scrollHeight - clientHeight));
            const previous = previousOffset.current ?? 0;
            if (previous === offset) return;
            previousOffset.current = offset;
            const direction = previous < offset ? 'down' : 'up';
            onScroll?.(offset, direction);
            currentTarget.dataset.scrolling = 'true';
            if (scrollEndTimeoutRef.current) clearTimeout(scrollEndTimeoutRef.current);
            scrollEndTimeoutRef.current = setTimeout(() => {
                delete currentTarget.dataset.scrolling;
                onScrollEnd?.(offset, direction);
                scrollEndTimeoutRef.current = null;
            }, 150);
        };

        useEffect(() => {
            return () => {
                if (scrollEndTimeoutRef.current) {
                    clearTimeout(scrollEndTimeoutRef.current);
                }
                if (lookaheadTimerRef.current) {
                    clearTimeout(lookaheadTimerRef.current);
                }
            };
        }, []);

        // v2 repeats this notification when callback identities change, even for the same rows.
        const lastRange = useRef<null | { startIndex: number; stopIndex: number }>(null);
        const handleOnItemsRendered = useCallback(
            ({ startIndex, stopIndex }: { startIndex: number; stopIndex: number }) => {
                const columnCount = tableMetaRef.current?.columnCount || 0;
                const range = {
                    startIndex: startIndex * columnCount,
                    stopIndex: stopIndex * columnCount,
                };
                if (
                    lastRange.current?.startIndex === range.startIndex &&
                    lastRange.current.stopIndex === range.stopIndex
                )
                    return;
                lastRange.current = range;
                onRangeChanged?.(range);

                if (lookaheadTimerRef.current) {
                    clearTimeout(lookaheadTimerRef.current);
                }

                if (columnCount <= 0 || !getItem) {
                    return;
                }

                lookaheadTimerRef.current = setTimeout(() => {
                    lookaheadTimerRef.current = null;
                    const startLookahead = (stopIndex + 1) * columnCount;
                    const maxIndex = itemCount - 1;
                    const upcomingItems: Array<{
                        _itemType?: LibraryItem;
                        _serverId?: string;
                        imageId?: null | string;
                        imageUrl?: null | string;
                    }> = [];

                    for (
                        let idx = startLookahead;
                        idx <= maxIndex && upcomingItems.length < 24;
                        idx += 1
                    ) {
                        const item = getItem(idx) as
                            | null
                            | undefined
                            | {
                                  _itemType?: LibraryItem;
                                  _serverId?: string;
                                  imageId?: null | string;
                                  imageUrl?: null | string;
                              };
                        if (item && (item.imageId || item.imageUrl)) {
                            upcomingItems.push(item);
                        }
                    }

                    if (upcomingItems.length > 0) {
                        preloadItemImages(upcomingItems, itemType, 'itemCard', 24, {
                            priority: 'low',
                        });
                    }
                }, 80);
            },
            [getItem, itemCount, itemType, onRangeChanged, tableMetaRef],
        );

        const offset =
            !tableMeta || !initialTop || currentPage
                ? 0
                : initialTop.type === 'offset'
                  ? initialTop.to
                  : Math.floor(initialTop.to / tableMeta.columnCount) * tableMeta.itemHeight;
        useLayoutEffect(() => {
            if (!tableMeta || previousOffset.current !== null) return;
            previousOffset.current = offset;
            onScroll?.(offset, 'down');
        }, [tableMeta, offset, onScroll]);

        if (!tableMeta) return null;
        return (
            <List
                defaultHeight={height}
                defaultScrollOffset={offset}
                listRef={attachList}
                onRowsRendered={handleOnItemsRendered}
                onScroll={handleOnScroll}
                overscanCount={2}
                rowComponent={ListComponent}
                rowCount={tableMeta.rowCount}
                rowHeight={tableMeta.itemHeight}
                rowProps={itemData}
                style={{
                    flexGrow: 0,
                    height,
                    maxHeight: 'none',
                    overflow: 'auto',
                    width,
                    willChange: 'transform',
                }}
            />
        );
    },
);

VirtualizedGridList.displayName = 'VirtualizedGridList';

export interface GridItemProps {
    columns: number;
    controls: ItemCardProps['controls'];
    dataVersion?: number;
    enableDrag?: boolean;
    enableExpansion?: boolean;
    enableMultiSelect: boolean;
    enableSelection?: boolean;
    gap: 'lg' | 'md' | 'sm' | 'xl' | 'xs';
    getItem?: (index: number) => ItemCardProps['data'];
    internalState: ItemListStateActions;
    itemCount: number;
    itemType: LibraryItem;
    rows?: ItemCardProps['rows'];
    size?: 'compact' | 'default' | 'large';
    tableMeta: null | {
        columnCount: number;
        itemHeight: number;
        rowCount: number;
    };
}

export interface GridTableMeta {
    columnCount: number;
    itemHeight: number;
    rowCount: number;
}

export interface ItemGridListProps {
    currentPage?: number;
    data: unknown[];
    dataVersion?: number;
    enableDrag?: boolean;
    enableEntranceAnimation?: boolean;
    enableExpansion?: boolean;
    enableMultiSelect?: boolean;
    enableSelection?: boolean;
    enableSelectionDialog?: boolean;
    gap?: 'lg' | 'md' | 'sm' | 'xl' | 'xs';
    getItem?: (index: number) => ItemCardProps['data'];
    getItemIndex?: (rowId: string) => number | undefined;
    getLoadedItems?: () => unknown[];
    getRowId?: ((item: unknown) => string) | string;
    initialTop?: {
        to: number;
        type: 'index' | 'offset';
    };
    itemCount?: number;
    itemsPerRow?: number;
    itemType: LibraryItem;
    onRangeChanged?: (range: { startIndex: number; stopIndex: number }) => void;
    onScroll?: (offset: number, direction: 'down' | 'up') => void;
    onScrollEnd?: (offset: number, direction: 'down' | 'up') => void;
    overrideControls?: Partial<ItemControls>;
    ref?: Ref<ItemListHandle>;
    rows?: ItemCardProps['rows'];
    size?: 'compact' | 'default' | 'large';
}

export function calculateGridTableMeta({
    dataLength,
    itemsPerRow,
    rowsCount,
    size,
    width,
}: {
    dataLength: number;
    itemsPerRow?: number;
    rowsCount?: number;
    size?: 'compact' | 'default' | 'large';
    width: number;
}): GridTableMeta | null {
    if (width <= 0) {
        return null;
    }

    const isSm = width >= 600;
    const isMd = width >= 768;
    const isLg = width >= 960;
    const isXl = width >= 1200;
    const is2xl = width >= 1440;
    const is3xl = width >= 1920;
    const is4xl = width >= 2560;

    let dynamicItemsPerRow = 2;

    if (is4xl) {
        dynamicItemsPerRow = 10;
    } else if (is3xl) {
        dynamicItemsPerRow = 8;
    } else if (is2xl) {
        dynamicItemsPerRow = 7;
    } else if (isXl) {
        dynamicItemsPerRow = 6;
    } else if (isLg) {
        dynamicItemsPerRow = 5;
    } else if (isMd) {
        dynamicItemsPerRow = 4;
    } else if (isSm) {
        dynamicItemsPerRow = 3;
    }

    if (size === 'large') {
        dynamicItemsPerRow = Math.round(dynamicItemsPerRow * 0.75);
        if (dynamicItemsPerRow < 1) {
            dynamicItemsPerRow = 1;
        }
    }

    const setItemsPerRow = itemsPerRow || dynamicItemsPerRow;
    const widthPerItem = Number(width) / setItemsPerRow;
    if (widthPerItem === 0) {
        return null;
    }

    // For compact size, don't include text lines in height calculation
    // CompactItemCard has a different layout that doesn't need the extra space
    const itemHeight =
        size === 'compact' ? widthPerItem : widthPerItem + (rowsCount ?? getDataRowsCount()) * 26;

    return {
        columnCount: setItemsPerRow,
        itemHeight,
        rowCount: Math.ceil(dataLength / setItemsPerRow),
    };
}

// Keep adjacent keyboard moves at the viewport edge. v2 smart alignment centers every hidden row.
export function gridScrollOffset(
    { columnCount, itemHeight, rowCount }: GridTableMeta,
    index: number,
    height: number,
    current: number,
    align?: 'bottom' | 'center' | 'top',
) {
    const row = Math.max(0, Math.min(rowCount - 1, Math.floor(index / columnCount)));
    const top = row * itemHeight;
    const start = Math.min(top, Math.max(0, rowCount * itemHeight - height));
    const end = Math.max(0, top - height + itemHeight);
    if (align === 'top') return start;
    if (align === 'bottom') return end;
    if (align === 'center' || current < end - height || current > start + height) {
        const middle = Math.round((start + end) / 2);
        return middle < Math.ceil(height / 2) ? 0 : middle;
    }
    return current < end ? end : Math.min(current, start);
}

const BaseItemGridList = ({
    currentPage,
    data,
    dataVersion,
    enableDrag = true,
    enableEntranceAnimation = true,
    enableExpansion = false,
    enableMultiSelect = false,
    enableSelection = true,
    gap = 'sm',
    getItem,
    getItemIndex,
    getLoadedItems,
    getRowId,
    initialTop,
    itemCount,
    itemsPerRow,
    itemType,
    onRangeChanged,
    onScroll,
    onScrollEnd,
    overrideControls,
    ref,
    rows,
    size = 'default',
}: ItemGridListProps) => {
    const rootRef = useRef<HTMLDivElement | null>(null);
    const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
    const { ref: containerRef, width: containerWidth } = useElementSize();
    const { focused, ref: containerFocusRef } = useFocusWithin();
    const handleRef = useRef<ItemListHandle | null>(null);
    const mergedContainerRef = useMergedRef(containerRef, rootRef, containerFocusRef);

    const resolvedItemCount = itemCount ?? data.length;
    const resolvedGetItem = useCallback<(index: number) => ItemCardProps['data']>(
        (index: number) => {
            return (getItem ? getItem(index) : (data as any[])[index]) as ItemCardProps['data'];
        },
        [data, getItem],
    );

    const dataRef = useRef(data);
    const getLoadedItemsRef = useRef(getLoadedItems);
    dataRef.current = data;
    getLoadedItemsRef.current = getLoadedItems;

    const getDataFn = useCallback(() => {
        const loadedItems = getLoadedItemsRef.current?.();
        if (loadedItems?.length) {
            return loadedItems;
        }
        return dataRef.current ?? [];
    }, []);

    const extractRowId = useMemo(() => createExtractRowId(getRowId), [getRowId]);

    const internalState = useItemListState(getDataFn, extractRowId);

    const [initialize, osInstance] = useOverlayScrollbars({
        defer: false,
        events: {
            initialized(osInstance) {
                const { viewport } = osInstance.elements();
                viewport.style.overflowX = `var(--os-viewport-overflow-x)`;
                viewport.style.overflowY = `var(--os-viewport-overflow-y)`;
            },
        },
        options: {
            overflow: { x: 'hidden', y: 'scroll' },
            paddingAbsolute: true,
            scrollbars: {
                autoHide: 'leave',
                autoHideDelay: 500,
                pointers: ['mouse', 'pen', 'touch'],
                theme: 'feishin-os-scrollbar',
            },
        },
    });

    const tableMetaRef = useRef<null | {
        columnCount: number;
        itemHeight: number;
        rowCount: number;
    }>(null);

    const [tableMetaVersion, setTableMetaVersion] = useState(0);
    useEffect(() => {
        const root = rootRef.current;
        if (!root || !viewport) return;
        initialize({ elements: { viewport }, target: root });
        return () => osInstance()?.destroy();
    }, [initialize, osInstance, viewport]);

    useLayoutEffect(() => {
        const container = rootRef.current;
        if (!container) return;

        const meta = calculateGridTableMeta({
            dataLength: resolvedItemCount,
            itemsPerRow,
            rowsCount: rows?.length,
            size,
            width: containerWidth,
        });
        if (!meta) return;

        const current = tableMetaRef.current;
        if (
            !current ||
            current.columnCount !== meta.columnCount ||
            current.itemHeight !== meta.itemHeight ||
            current.rowCount !== meta.rowCount
        ) {
            tableMetaRef.current = meta;
            container.style.setProperty('--grid-column-count', String(meta.columnCount));
            container.style.setProperty('--grid-item-height', `${meta.itemHeight}px`);
            container.style.setProperty('--grid-row-count', String(meta.rowCount));
            setTableMetaVersion((v) => v + 1);
        }
    }, [containerWidth, itemsPerRow, resolvedItemCount, rows?.length, size]);

    const controls = useDefaultItemListControls({
        enableMultiSelect,
        overrides: overrideControls,
    });

    const scrollToIndex = useCallback(
        (index: number, options?: { align?: 'bottom' | 'center' | 'top' }) => {
            const meta = tableMetaRef.current;
            if (!viewport || !meta?.rowCount) return;
            viewport.scrollTo({
                behavior: 'instant',
                top: gridScrollOffset(
                    meta,
                    index,
                    viewport.clientHeight,
                    viewport.scrollTop,
                    options?.align,
                ),
            });
        },
        [viewport],
    );
    const scrollToOffset = useCallback(
        (offset: number) => {
            viewport?.scrollTo({ behavior: 'instant', top: offset });
        },
        [viewport],
    );

    const handleKeyDown = useCallback(
        (e: React.KeyboardEvent<HTMLDivElement>) => {
            if (!enableSelection || !tableMetaRef.current) return;
            if (
                e.key !== 'ArrowDown' &&
                e.key !== 'ArrowUp' &&
                e.key !== 'ArrowLeft' &&
                e.key !== 'ArrowRight'
            )
                return;
            e.preventDefault();
            e.stopPropagation();

            const selected = internalState.getSelected();
            let currentIndex = -1;

            if (selected.length > 0) {
                const lastSelected = selected[selected.length - 1];
                const lastRowId = internalState.extractRowId(lastSelected);
                if (lastRowId) {
                    currentIndex =
                        getItemIndex?.(lastRowId) ??
                        data.findIndex((d: any) => {
                            const rowId = internalState.extractRowId(d);
                            return rowId === lastRowId;
                        });
                }
            }

            // Calculate grid position
            const currentRow =
                currentIndex !== -1
                    ? Math.floor(currentIndex / tableMetaRef.current.columnCount)
                    : 0;
            const currentCol =
                currentIndex !== -1 ? currentIndex % tableMetaRef.current.columnCount : 0;
            const totalRows = Math.ceil(resolvedItemCount / tableMetaRef.current.columnCount);

            let newIndex = 0;
            if (currentIndex !== -1) {
                switch (e.key) {
                    case 'ArrowDown': {
                        // Move down one row
                        const nextRow = currentRow + 1;
                        if (nextRow < totalRows) {
                            const nextRowStart = nextRow * tableMetaRef.current.columnCount;
                            const nextRowEnd = Math.min(
                                nextRowStart + tableMetaRef.current.columnCount - 1,
                                resolvedItemCount - 1,
                            );
                            // Keep same column position, or use last item in row if column doesn't exist
                            newIndex = Math.min(nextRowStart + currentCol, nextRowEnd);
                        } else {
                            newIndex = currentIndex;
                        }
                        break;
                    }
                    case 'ArrowLeft': {
                        // Move left, wrap to previous row if at start of row
                        if (currentCol > 0) {
                            newIndex = currentIndex - 1;
                        } else if (currentRow > 0) {
                            // Wrap to end of previous row
                            newIndex = Math.max(
                                (currentRow - 1) * tableMetaRef.current.columnCount +
                                    tableMetaRef.current.columnCount -
                                    1,
                                0,
                            );
                            newIndex = Math.min(newIndex, resolvedItemCount - 1);
                        } else {
                            newIndex = currentIndex;
                        }
                        break;
                    }
                    case 'ArrowRight': {
                        // Move right, wrap to next row if at end of row
                        if (
                            currentCol < tableMetaRef.current.columnCount - 1 &&
                            currentIndex < resolvedItemCount - 1
                        ) {
                            newIndex = currentIndex + 1;
                        } else if (currentRow < totalRows - 1) {
                            // Wrap to start of next row
                            newIndex = Math.min(
                                (currentRow + 1) * tableMetaRef.current.columnCount,
                                resolvedItemCount - 1,
                            );
                        } else {
                            newIndex = currentIndex;
                        }
                        break;
                    }
                    case 'ArrowUp': {
                        // Move up one row
                        const prevRow = currentRow - 1;
                        if (prevRow >= 0) {
                            const prevRowStart = prevRow * tableMetaRef.current.columnCount;
                            const prevRowEnd = Math.min(
                                prevRowStart + tableMetaRef.current.columnCount - 1,
                                resolvedItemCount - 1,
                            );
                            // Keep same column position, or use last item in row if column doesn't exist
                            newIndex = Math.min(prevRowStart + currentCol, prevRowEnd);
                        } else {
                            newIndex = currentIndex;
                        }
                        break;
                    }
                }
            } else {
                // No selection, start at first item
                newIndex = 0;
            }

            const newItem: any = resolvedGetItem(newIndex);
            if (!newItem) return;

            // Handle Shift + Arrow for incremental range selection (matches shift+click behavior)
            if (e.shiftKey) {
                const selectedItems = internalState.getSelected();
                const lastSelectedItem = selectedItems[selectedItems.length - 1];

                if (lastSelectedItem) {
                    // Find the indices of the last selected item and new item
                    const lastRowId = internalState.extractRowId(lastSelectedItem);
                    if (!lastRowId) return;

                    const lastIndex =
                        getItemIndex?.(lastRowId) ??
                        data.findIndex((d: any) => {
                            const rowId = internalState.extractRowId(d);
                            return rowId === lastRowId;
                        });

                    if (lastIndex !== -1 && newIndex !== -1) {
                        // Create range selection from last selected to new position
                        const startIndex = Math.min(lastIndex, newIndex);
                        const stopIndex = Math.max(lastIndex, newIndex);

                        const rangeItems: ItemListStateItemWithRequiredProperties[] = [];
                        for (let i = startIndex; i <= stopIndex; i++) {
                            const rangeItem = resolvedGetItem(i);
                            if (
                                rangeItem &&
                                typeof rangeItem === 'object' &&
                                '_serverId' in rangeItem &&
                                'itemType' in rangeItem &&
                                internalState.extractRowId(rangeItem)
                            ) {
                                rangeItems.push(
                                    rangeItem as unknown as ItemListStateItemWithRequiredProperties,
                                );
                            }
                        }

                        // Add range items to selection (matching shift+click behavior)
                        const currentSelected = internalState.getSelected();
                        const newSelected: ItemListStateItemWithRequiredProperties[] = [
                            ...currentSelected.filter(
                                (item): item is ItemListStateItemWithRequiredProperties =>
                                    typeof item === 'object' && item !== null,
                            ),
                        ];
                        rangeItems.forEach((rangeItem) => {
                            const rangeRowId = internalState.extractRowId(rangeItem);
                            if (
                                rangeRowId &&
                                !newSelected.some(
                                    (selected) =>
                                        internalState.extractRowId(selected) === rangeRowId,
                                )
                            ) {
                                newSelected.push(rangeItem);
                            }
                        });

                        // Ensure the last item in selection is the item at newIndex for incremental extension
                        const newItemListItem = newItem as ItemListStateItemWithRequiredProperties;
                        const newItemRowId = internalState.extractRowId(newItemListItem);
                        if (newItemRowId) {
                            // Remove the new item from its current position if it exists
                            const filteredSelected = newSelected.filter(
                                (item) => internalState.extractRowId(item) !== newItemRowId,
                            );
                            // Add it at the end so it becomes the last selected item
                            filteredSelected.push(newItemListItem);
                            internalState.setSelected(filteredSelected);
                        }
                    }
                } else {
                    // No previous selection, just select the new item
                    const newItemListItem = newItem as ItemListStateItemWithRequiredProperties;
                    if (internalState.extractRowId(newItemListItem)) {
                        internalState.setSelected([newItemListItem]);
                    }
                }
            } else {
                // Without Shift: select only the new item
                const newItemListItem = newItem as ItemListStateItemWithRequiredProperties;
                if (internalState.extractRowId(newItemListItem)) {
                    internalState.setSelected([newItemListItem]);
                }
            }

            scrollToIndex(newIndex);
        },
        [
            data,
            enableSelection,
            getItemIndex,
            internalState,
            resolvedGetItem,
            resolvedItemCount,
            scrollToIndex,
        ],
    );

    const imperativeHandle: ItemListHandle = useMemo(() => {
        return {
            internalState,
            scrollToIndex: (index: number, options?: { align?: 'bottom' | 'center' | 'top' }) => {
                scrollToIndex(index, options);
            },
            scrollToOffset: (offset: number) => {
                scrollToOffset(offset);
            },
        };
    }, [internalState, scrollToIndex, scrollToOffset]);

    useEffect(() => {
        handleRef.current = imperativeHandle;
    }, [imperativeHandle]);

    useImperativeHandle(ref, () => imperativeHandle, [imperativeHandle]);

    useListHotkeys({
        controls,
        focusContainerRef: rootRef,
        focused,
        internalState,
        itemType,
    });

    return (
        <motion.div
            className={styles.itemGridContainer}
            data-overlayscrollbars-initialize=""
            onKeyDown={handleKeyDown}
            onMouseDown={(e) => (e.currentTarget as HTMLDivElement).focus()}
            ref={mergedContainerRef}
            tabIndex={0}
            {...animationProps.fadeIn}
            transition={{ duration: enableEntranceAnimation ? 0.5 : 0, ease: 'anticipate' }}
        >
            <AutoSizer>
                {({ height, width }) => (
                    <VirtualizedGridList
                        _tableMetaVersion={tableMetaVersion}
                        controls={controls}
                        currentPage={currentPage}
                        dataVersion={dataVersion}
                        enableDrag={enableDrag}
                        enableExpansion={enableExpansion}
                        enableMultiSelect={enableMultiSelect}
                        enableSelection={enableSelection}
                        gap={gap}
                        getItem={resolvedGetItem}
                        height={height}
                        initialTop={initialTop}
                        internalState={internalState}
                        itemCount={resolvedItemCount}
                        itemType={itemType}
                        onRangeChanged={onRangeChanged}
                        onScroll={onScroll ?? NOOP}
                        onScrollEnd={onScrollEnd ?? NOOP}
                        onViewport={setViewport}
                        rows={rows}
                        size={size}
                        tableMetaRef={tableMetaRef}
                        width={width}
                    />
                )}
            </AutoSizer>
        </motion.div>
    );
};

const ListComponent = (props: RowComponentProps<GridItemProps>) => {
    const { index, style } = props;
    const {
        columns,
        controls,
        enableDrag,
        enableMultiSelect,
        gap,
        getItem,
        itemCount,
        itemType,
        rows,
        size,
    } = props;

    const items: ReactNode[] = [];
    const startIndex = index * columns;
    const stopIndex = Math.min(itemCount - 1, startIndex + columns - 1);

    for (let i = startIndex; i <= stopIndex; i++) {
        const item = getItem ? getItem(i) : undefined;
        items.push(
            <div
                className={clsx(styles.itemRow, styles[`gap-${gap}`])}
                key={`card-${i}-${index}`}
                style={{ '--columns': columns } as CSSProperties}
            >
                <ItemCard
                    controls={controls}
                    data={item}
                    enableDrag={enableDrag}
                    enableExpansion={props.enableExpansion}
                    enableMultiSelect={enableMultiSelect}
                    imageAsLink={!enableMultiSelect}
                    internalState={props.internalState}
                    itemType={itemType}
                    rows={rows}
                    type={size === 'compact' ? 'compact' : 'poster'}
                    withControls
                />
            </div>,
        );
    }
    return (
        <div {...props.ariaAttributes} className={styles.itemList} style={style}>
            {items}
        </div>
    );
};

export const ItemGridList = memo(BaseItemGridList);

ItemGridList.displayName = 'ItemGridList';
