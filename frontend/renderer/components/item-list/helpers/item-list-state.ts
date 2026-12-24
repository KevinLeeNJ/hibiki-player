import type { LibraryItem } from '/@/shared/types/domain-types';

import { useMemo, useState, useSyncExternalStore } from 'react';
import { createStore, type StoreApi } from 'zustand/vanilla';

export interface ItemListStateActions {
    clearSelected: () => void;
    extractRowId: ExtractRowId;
    findItemIndex: (rowId: string) => number;
    getData: () => unknown[];
    getSelected: () => unknown[];
    isAllSelected: () => boolean;
    isSelected: (rowId: string) => boolean;
    selectAll: () => void;
    setDragging: (items: Row[]) => void;
    setSelected: (items: Row[]) => void;
    store: Pick<StoreApi<ItemListState>, 'getState' | 'subscribe'>;
    toggleSelected: (item: Row) => void;
}

export interface ItemListStateItem {
    _itemType: LibraryItem;
    _serverId: string;
    id: string;
    imageId: null | string;
}

export type ItemListStateItemWithRequiredProperties = Omit<ItemListStateItem, 'imageId'> &
    Record<string, unknown>;
type ExtractRowId = (item: unknown) => string | undefined;

interface ItemListState {
    dragging: ReadonlySet<string>;
    selected: ReadonlyMap<string, unknown>;
    version: number;
}

type Row = ItemListStateItemWithRequiredProperties;

const noopSubscribe = () => () => {};

export const useItemListStateSubscription = <T>(
    actions: ItemListStateActions | undefined,
    selector: (state: ItemListState | null) => T,
): T => {
    const store = actions?.store;
    return useSyncExternalStore(store?.subscribe ?? noopSubscribe, () =>
        selector(store?.getState() ?? null),
    );
};

export const useItemSelectionState = (
    actions: ItemListStateActions | undefined,
    rowId: string | undefined,
): boolean =>
    useItemListStateSubscription(actions, (state) => !!rowId && !!state?.selected.has(rowId));

export const useItemDraggingState = (
    actions: ItemListStateActions | undefined,
    rowId: string | undefined,
): boolean =>
    useItemListStateSubscription(actions, (state) => !!rowId && !!state?.dragging.has(rowId));

const isRow = (item: unknown): item is object => !!item && typeof item === 'object';

export const hasRequiredStateItemProperties = (
    item: unknown,
): item is ItemListStateItemWithRequiredProperties => {
    return (
        typeof item === 'object' &&
        item !== null &&
        'id' in item &&
        typeof (item as Record<string, unknown>).id === 'string' &&
        '_serverId' in item &&
        typeof (item as Record<string, unknown>)._serverId === 'string' &&
        '_itemType' in item &&
        typeof (item as Record<string, unknown>)._itemType === 'string'
    );
};

export interface SelectItemRangeOptions {
    findItemIndex?: (rowId: string) => number;
    getItemAtIndex?: (index: number) => unknown;
    moveTargetToEnd?: boolean;
    targetIndex?: number;
}

export const selectItemRangeInState = (
    internalState: ItemListStateActions,
    targetRowId: string,
    lastSelectedItem: unknown,
    options?: SelectItemRangeOptions,
): boolean => {
    const validData = options?.getItemAtIndex ? undefined : internalState.getData().filter(isRow);
    const lastRowId = internalState.extractRowId(lastSelectedItem);
    if (!lastRowId) {
        return false;
    }

    const resolveIndex = options?.findItemIndex ?? internalState.findItemIndex;
    const lastIndex = resolveIndex(lastRowId);
    const currentIndex = options?.targetIndex ?? resolveIndex(targetRowId);
    if (lastIndex === -1 || currentIndex === -1) {
        return false;
    }

    const startIndex = Math.min(lastIndex, currentIndex);
    const stopIndex = Math.max(lastIndex, currentIndex);
    const rangeItems: ItemListStateItemWithRequiredProperties[] = [];
    for (let i = startIndex; i <= stopIndex; i++) {
        const rangeItem = options?.getItemAtIndex ? options.getItemAtIndex(i) : validData![i];
        if (
            rangeItem &&
            typeof rangeItem === 'object' &&
            '_serverId' in rangeItem &&
            '_itemType' in rangeItem &&
            internalState.extractRowId(rangeItem)
        ) {
            rangeItems.push(rangeItem as ItemListStateItemWithRequiredProperties);
        }
    }

    const newSelected = internalState.getSelected().filter(isRow) as Row[];
    for (const rangeItem of rangeItems) {
        const rangeRowId = internalState.extractRowId(rangeItem);
        if (
            rangeRowId &&
            !newSelected.some((selected) => internalState.extractRowId(selected) === rangeRowId)
        ) {
            newSelected.push(rangeItem);
        }
    }

    if (options?.moveTargetToEnd) {
        const targetItem = options.getItemAtIndex
            ? options.getItemAtIndex(currentIndex)
            : validData![currentIndex];
        if (isRow(targetItem) && internalState.extractRowId(targetItem) === targetRowId) {
            const filtered = newSelected.filter(
                (item) => internalState.extractRowId(item) !== targetRowId,
            );
            filtered.push(targetItem as Row);
            internalState.setSelected(filtered);
            return true;
        }
    }

    internalState.setSelected(newSelected);
    return true;
};

const indexRows = (rows: unknown[], extractRowId: ExtractRowId) => {
    const indexed = new Map<string, unknown>();
    for (const row of rows) {
        const id = extractRowId(row);
        if (id) indexed.set(id, row);
    }
    return indexed;
};

// Rows outside the loaded page follow visible rows in their original selection order.
const selectedInListOrder = (
    selected: ReadonlyMap<string, unknown>,
    data: unknown[],
    extractRowId: ExtractRowId,
): unknown[] => {
    const order = new Map<string, number>();
    data.forEach((row, index) => {
        const id = isRow(row) && extractRowId(row);
        if (id) order.set(id, index);
    });
    const indexOf = (row: unknown) => order.get(extractRowId(row) ?? '') ?? Infinity;
    return Array.from(selected.values()).sort((a, b) => indexOf(a) - indexOf(b));
};

const createListActions = (
    store: StoreApi<ItemListState>,
    getRows: () => unknown[],
    extractRowId: ExtractRowId,
): ItemListStateActions => {
    const rows = () => getRows().filter(isRow);
    const setSelection = (selected: ReadonlyMap<string, unknown>) =>
        store.setState(({ version }) => ({ selected, version: version + 1 }));
    const setSelected = (items: unknown[]) => setSelection(indexRows(items, extractRowId));

    return {
        clearSelected: () => setSelection(new Map()),
        extractRowId,
        findItemIndex: (rowId) => rows().findIndex((item) => extractRowId(item) === rowId),
        getData: () => getRows().filter((item) => item != null),
        getSelected: () => selectedInListOrder(store.getState().selected, getRows(), extractRowId),
        isAllSelected: () => store.getState().selected.size === rows().length,
        isSelected: (rowId) => store.getState().selected.has(rowId),
        selectAll: () => setSelected(rows()),
        setDragging: (items) => {
            const dragging = new Set<string>();
            for (const item of items) {
                const id = extractRowId(item);
                if (id) dragging.add(id);
            }
            store.setState(({ version }) => ({ dragging, version: version + 1 }));
        },
        setSelected,
        store,
        toggleSelected: (item) => {
            const id = extractRowId(item);
            if (!id) return;
            const next = new Map(store.getState().selected);
            if (!next.delete(id)) next.set(id, item);
            setSelection(next);
        },
    };
};

export const useItemListState = (
    getRows: () => unknown[],
    extractRowId: ExtractRowId,
): ItemListStateActions => {
    const [store] = useState(() =>
        createStore<ItemListState>(() => ({
            dragging: new Set(),
            selected: new Map(),
            version: 0,
        })),
    );
    return useMemo(
        () => createListActions(store, getRows, extractRowId),
        [store, getRows, extractRowId],
    );
};
