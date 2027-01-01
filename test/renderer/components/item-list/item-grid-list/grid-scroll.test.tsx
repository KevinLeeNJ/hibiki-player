import type { ItemListHandle } from '/@/renderer/components/item-list/types';

// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import {
    gridScrollOffset,
    ItemGridList,
} from '/@/renderer/components/item-list/item-grid-list/item-grid-list';
import { LibraryItem } from '/@/shared/types/domain-types';

vi.mock('react-virtualized-auto-sizer', () => ({
    default: ({
        children,
    }: {
        children: (size: { height: number; width: number }) => React.ReactNode;
    }) => children({ height: 400, width: 400 }),
}));
vi.mock('overlayscrollbars-react', () => ({ useOverlayScrollbars: () => [vi.fn(), vi.fn()] }));
vi.mock('/@/shared/hooks/use-element-size', () => ({ useElementSize: () => ({ width: 400 }) }));
vi.mock('/@/renderer/components/item-card/item-card', () => ({
    ItemCard: ({ data }: { data: { id: string } }) => <span>{data.id}</span>,
}));
vi.mock('/@/renderer/components/item-list/helpers/item-list-state', () => ({
    useItemListState: () => ({}),
}));
vi.mock('/@/renderer/components/item-list/helpers/item-list-controls', () => ({
    useDefaultItemListControls: () => ({}),
}));
vi.mock('/@/renderer/components/item-list/helpers/use-list-hotkeys', () => ({
    useListHotkeys: vi.fn(),
}));
vi.mock('/@/renderer/utils/cover-preloader', () => ({ preloadItemImages: vi.fn() }));

afterEach(() => {
    cleanup();
    vi.useRealTimers();
});
it('restores a grid row, renders two overscan rows and reports item offsets after scrolling', () => {
    vi.useFakeTimers();
    const ref = createRef<ItemListHandle>();
    const onScrollEnd = vi.fn();
    const onRangeChanged = vi.fn();
    const { getAllByRole, getByRole } = render(
        <ItemGridList
            data={Array.from({ length: 100 }, (_, id) => ({ id: String(id) }))}
            initialTop={{ to: 11, type: 'index' }}
            itemType={LibraryItem.ALBUM}
            onRangeChanged={onRangeChanged}
            onScrollEnd={onScrollEnd}
            ref={ref}
            size="compact"
        />,
    );
    const list = getByRole('list');
    expect(list.scrollTop).toBe(1000);
    expect(onRangeChanged).toHaveBeenCalledTimes(1);
    expect(getAllByRole('listitem')).toHaveLength(6);
    expect(onRangeChanged).toHaveBeenLastCalledWith({ startIndex: 10, stopIndex: 12 });
    Object.defineProperties(list, { clientHeight: { value: 400 }, scrollHeight: { value: 10000 } });
    list.scrollTo = vi.fn(({ top }: ScrollToOptions) => {
        list.scrollTop = top ?? 0;
    }) as typeof list.scrollTo;
    ref.current?.scrollToIndex(14, { align: 'bottom' });
    expect(list.scrollTop).toBe(1200);
    fireEvent.scroll(list);
    expect(onRangeChanged).toHaveBeenLastCalledWith({ startIndex: 12, stopIndex: 14 });
    vi.advanceTimersByTime(150);
    expect(onScrollEnd).toHaveBeenCalledWith(1200, 'down');
    ref.current?.scrollToOffset(40);
    expect(list.scrollTop).toBe(40);
});
it('keeps nearby keyboard navigation at the edge and centers distant rows', () => {
    const meta = { columnCount: 2, itemHeight: 200, rowCount: 50 };
    expect(gridScrollOffset(meta, 14, 400, 1000)).toBe(1200);
    expect(gridScrollOffset(meta, 8, 400, 1000)).toBe(800);
    expect(gridScrollOffset(meta, 40, 400, 1000)).toBe(3900);
    expect(gridScrollOffset(meta, 0, 400, 1000, 'center')).toBe(0);
});
