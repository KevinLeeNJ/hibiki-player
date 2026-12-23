import {
    ItemListAction,
    ItemListState,
    ItemListStateItemWithRequiredProperties,
} from './item-list-state';

/**
 * Action creators for item grid state management
 * These can be reused across different components and contexts
 */
export const itemListActions = {
    clearAll: (): ItemListAction => ({
        type: 'CLEAR_ALL',
    }),

    clearExpanded: (): ItemListAction => ({
        type: 'CLEAR_EXPANDED',
    }),

    clearSelected: (): ItemListAction => ({
        type: 'CLEAR_SELECTED',
    }),

    setDragging: (
        items: ItemListStateItemWithRequiredProperties[],
        extractRowId: (item: unknown) => string | undefined,
    ): ItemListAction => ({
        extractRowId,
        payload: items,
        type: 'SET_DRAGGING',
    }),

    setExpanded: (
        items: ItemListStateItemWithRequiredProperties[],
        extractRowId: (item: unknown) => string | undefined,
    ): ItemListAction => ({
        extractRowId,
        payload: items,
        type: 'SET_EXPANDED',
    }),

    setSelected: (
        items: ItemListStateItemWithRequiredProperties[],
        extractRowId: (item: unknown) => string | undefined,
    ): ItemListAction => ({
        extractRowId,
        payload: items,
        type: 'SET_SELECTED',
    }),

    toggleExpanded: (
        item: ItemListStateItemWithRequiredProperties,
        extractRowId: (item: unknown) => string | undefined,
    ): ItemListAction => ({
        extractRowId,
        payload: item,
        type: 'TOGGLE_EXPANDED',
    }),

    toggleSelected: (
        item: ItemListStateItemWithRequiredProperties,
        extractRowId: (item: unknown) => string | undefined,
    ): ItemListAction => ({
        extractRowId,
        payload: item,
        type: 'TOGGLE_SELECTED',
    }),
};

/**
 * Selector functions for item grid state
 * These can be reused to extract specific data from state
 */
export const itemListSelectors = {
    getDragging: (state: ItemListState): unknown[] => {
        return Array.from(state.draggingItems.values());
    },

    getDraggingCount: (state: ItemListState): number => {
        return state.dragging.size;
    },

    getDraggingIds: (state: ItemListState): string[] => {
        return Array.from(state.dragging);
    },

    getExpanded: (state: ItemListState): unknown[] => {
        return Array.from(state.expandedItems.values());
    },

    getExpandedCount: (state: ItemListState): number => {
        return state.expanded.size;
    },

    getExpandedIds: (state: ItemListState): string[] => {
        return Array.from(state.expanded);
    },

    getSelected: (state: ItemListState): unknown[] => {
        return Array.from(state.selectedItems.values());
    },

    getSelectedCount: (state: ItemListState): number => {
        return state.selected.size;
    },

    getSelectedIds: (state: ItemListState): string[] => {
        return Array.from(state.selected);
    },

    getVersion: (state: ItemListState): number => {
        return state.version;
    },

    hasAnyDragging: (state: ItemListState): boolean => {
        return state.dragging.size > 0;
    },

    hasAnyExpanded: (state: ItemListState): boolean => {
        return state.expanded.size > 0;
    },

    hasAnySelected: (state: ItemListState): boolean => {
        return state.selected.size > 0;
    },

    isDragging: (state: ItemListState, rowId: string): boolean => {
        return state.dragging.has(rowId);
    },

    isExpanded: (state: ItemListState, rowId: string): boolean => {
        return state.expanded.has(rowId);
    },

    isSelected: (state: ItemListState, rowId: string): boolean => {
        return state.selected.has(rowId);
    },
};
