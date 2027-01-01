// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
    selectItemRangeInState,
    useItemDraggingState,
    useItemListState,
    useItemListStateSubscription,
    useItemSelectionState,
} from '/@/renderer/components/item-list/helpers/item-list-state';
import { LibraryItem } from '/@/shared/types/domain-types';

const row = (id: string) => ({ _itemType: LibraryItem.SONG, _serverId: 'server', id });
const [a, b, c] = ['a', 'b', 'c'].map(row);
const getId = (item: unknown) => (item as { id: string }).id;

describe('item list state', () => {
    it('orders selection by current data, preserving unloaded rows and ignoring headers', () => {
        const { rerender, result } = renderHook(
            (data: unknown[]) => useItemListState(() => data, getId),
            { initialProps: [null, b, a] },
        );
        act(() => result.current.setSelected([c, a, b, b]));
        expect(result.current.getSelected()).toEqual([b, a, c]);
        expect(result.current.findItemIndex('a')).toBe(1);
        rerender([a, null, b]);
        expect(result.current.getSelected()).toEqual([a, b, c]);
        act(() => result.current.selectAll());
        expect(result.current.isAllSelected()).toBe(true);
        expect(result.current.getSelected()).toEqual([a, b]);
        act(() => result.current.clearSelected());
        expect(result.current.getSelected()).toEqual([]);
    });

    it('keeps drag and selection subscriptions independent and scoped to each list', () => {
        const { result } = renderHook(() => {
            const list = useItemListState(() => [a, b], getId);
            const other = useItemListState(() => [a], getId);
            return {
                dragging: useItemDraggingState(list, 'a'),
                list,
                otherSelected: useItemSelectionState(other, 'a'),
                selected: useItemSelectionState(list, 'a'),
                version: useItemListStateSubscription(list, (state) => state?.version),
            };
        });
        act(() => result.current.list.toggleSelected(a));
        act(() => result.current.list.setDragging([a, b]));
        expect(result.current).toMatchObject({
            dragging: true,
            otherSelected: false,
            selected: true,
            version: 2,
        });
        act(() => result.current.list.toggleSelected(a));
        expect(result.current).toMatchObject({ dragging: true, selected: false });
        act(() => result.current.list.setDragging([]));
        expect(result.current.dragging).toBe(false);
    });

    it('selects item ranges using custom index and getter callbacks with _itemType guard', () => {
        const invalid = { _serverId: 'server', id: 'invalid', itemType: LibraryItem.SONG };
        const items = [a, invalid, b, c];
        const { result } = renderHook(() => useItemListState(() => [], getId));
        act(() => result.current.setSelected([a]));
        act(() => {
            expect(
                selectItemRangeInState(result.current, 'c', a, {
                    findItemIndex: (rowId) => items.findIndex((item) => item.id === rowId),
                    getItemAtIndex: (index) => items[index],
                    moveTargetToEnd: true,
                    targetIndex: 3,
                }),
            ).toBe(true);
        });
        expect(result.current.getSelected().map(getId)).toEqual(['a', 'b', 'c']);
    });
});
