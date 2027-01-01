import type { ItemListStateActions } from '/@/renderer/components/item-list/helpers/item-list-state';
import type { TableItemProps } from '/@/renderer/components/item-list/item-table-list/item-table-list';

// @vitest-environment jsdom
import { cleanup, fireEvent, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useTablePaneSync } from '/@/renderer/components/item-list/item-table-list/hooks/use-table-pane-sync';
import { useTableScrollToIndex } from '/@/renderer/components/item-list/item-table-list/hooks/use-table-scroll-to-index';
import { ItemTableListStickyUI } from '/@/renderer/components/item-list/item-table-list/sticky-table';
import { createTableScrollShadowStore } from '/@/renderer/components/item-list/item-table-list/table-scroll-shadow-store';

const stop = vi.fn();
vi.mock('@atlaskit/pragmatic-drag-and-drop-auto-scroll/element', () => ({
    autoScrollForElements: () => stop,
}));
vi.mock('overlayscrollbars-react', () => ({ useOverlayScrollbars: () => [vi.fn(), vi.fn()] }));
vi.mock('motion/react', () => ({
    useInView: ({ current }: { current: HTMLElement }) => current.id === 'container',
}));
vi.mock('/@/renderer/store/settings.store', () => ({
    useWindowSettings: () => ({ windowBarStyle: 'other' }),
}));

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
        'ResizeObserver',
        class {
            disconnect = vi.fn();
            observe = vi.fn();
        },
    );
});
afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

function pane() {
    const current = document.createElement('div');
    const viewport = document.createElement('div');
    Object.defineProperties(viewport, {
        clientHeight: { value: 100 },
        scrollHeight: { value: 500 },
    });
    viewport.scrollTo = vi.fn(({ left, top }: ScrollToOptions) => {
        if (top != null) viewport.scrollTop = top;
        if (left != null) viewport.scrollLeft = left;
    }) as typeof viewport.scrollTo;
    current.append(viewport);
    return { current, viewport };
}

it.each([0, 1])(
    'syncs scroll positions and unregisters drag handlers with %i right columns',
    (right) => {
        const end = pane(),
            header = pane(),
            left = pane(),
            row = pane();
        const finish = vi.fn();
        const internalState = {} as ItemListStateActions;
        const { unmount } = renderHook(() =>
            useTablePaneSync({
                enableDrag: true,
                enableDragScroll: true,
                handleRef: { current: { internalState } },
                onScrollEndRef: { current: finish },
                pinnedLeftColumnCount: 1,
                pinnedLeftColumnRef: left,
                pinnedRightColumnCount: right,
                pinnedRightColumnRef: right ? end : { current: null },
                pinnedRowRef: header,
                rowRef: row,
                scrollContainerRef: row,
                scrollShadowStore: createTableScrollShadowStore(),
                scrollSyncKey: 'one',
            }),
        );
        vi.advanceTimersByTime(50);
        fireEvent.scroll(row.viewport, { target: { scrollLeft: 40, scrollTop: 60 } });
        expect(header.viewport.scrollLeft).toBe(40);
        expect((right ? end : left).viewport.scrollTop).toBe(60);
        vi.advanceTimersByTime(150);
        expect(finish).toHaveBeenCalledExactlyOnceWith(60, internalState);
        fireEvent.scroll(header.viewport, { target: { scrollLeft: 15 } });
        expect(row.viewport.scrollLeft).toBe(15);
        fireEvent.scroll(left.viewport, { target: { scrollTop: 100 } });
        if (right) {
            expect(end.viewport.scrollTop).toBe(100);
            fireEvent.scroll(end.viewport);
        }
        expect(row.viewport.scrollTop).toBe(100);
        unmount();
        expect(stop).toHaveBeenCalledTimes(2 + right);
        fireEvent.scroll(header.viewport, { target: { scrollLeft: 888 } });
        expect(row.viewport.scrollLeft).toBe(15);
        vi.advanceTimersByTime(200);
        expect(finish).toHaveBeenCalledTimes(1);
    },
);

it('keeps column indexes and group data offsets across all three sticky sections', () => {
    const container = pane(),
        row = pane();
    container.current.id = 'container';
    const renderGroup = vi.fn(({ groupIndex }: { groupIndex: number }) => (
        <div>group{groupIndex}</div>
    ));
    const cells = {
        calculatedColumnWidths: [40, 120, 60],
        columns: ['left', null, 'right'].map((pinned, id) => ({ id, pinned })),
        enableHeader: true,
        groups: [
            { itemCount: 2, render: renderGroup },
            { itemCount: 1, render: renderGroup },
        ],
        pinnedLeftColumnCount: 1,
        pinnedLeftColumnWidths: [40],
        pinnedRightColumnCount: 1,
        pinnedRightColumnWidths: [60],
    } as unknown as TableItemProps;
    const { getAllByRole } = render(
        <ItemTableListStickyUI
            CellComponent={({ ariaAttributes, columnIndex, style }) => (
                <div {...ariaAttributes} style={style}>
                    {columnIndex}
                </div>
            )}
            cells={cells}
            containerRef={container}
            enableStickyGroupRows
            enableStickyHeader
            getData={() => ['a', null, 'b', 'c']}
            getRowHeightWrapper={() => 40}
            headerHeight={30}
            pinnedLeftColumnRef={pane()}
            pinnedRightColumnRef={pane()}
            pinnedRowRef={pane()}
            rowRef={row}
        />,
    );
    expect(
        getAllByRole('gridcell').map((cell) => [
            cell.textContent,
            cell.style.width,
            cell.getAttribute('aria-colindex'),
        ]),
    ).toEqual([
        ['0', '40px', '1'],
        ['1', '120px', '2'],
        ['2', '60px', '3'],
    ]);
    expect(renderGroup).toHaveBeenLastCalledWith(
        expect.objectContaining({ groupIndex: 0, startDataIndex: 0 }),
    );
    const mainHeader = getAllByRole('gridcell')[1].parentElement!.parentElement!;
    mainHeader.scrollTo = vi.fn();
    fireEvent.scroll(row.viewport, { target: { scrollLeft: 37, scrollTop: 120 } });
    expect(mainHeader.scrollTo).toHaveBeenCalledWith({ behavior: 'instant', left: 37 });
    fireEvent.scroll(mainHeader, { target: { scrollLeft: 14 } });
    expect(row.viewport.scrollLeft).toBe(14);
    expect(renderGroup).toHaveBeenLastCalledWith(
        expect.objectContaining({ data: ['a', 'b', 'c'], groupIndex: 1, startDataIndex: 2 }),
    );
});

it('re-centers a followed row after album measurement until the user scrolls', () => {
    const row = pane();
    const { rerender, result } = renderHook(
        (height: number) =>
            useTableScrollToIndex({
                albumGroupContentHeights: new Map([['album', height]]),
                autoScrollToActiveRow: true,
                enableHeader: false,
                getRowHeight: (index) => (index === 0 ? height : 40),
                hasAlbumGroupColumn: true,
                pinnedLeftColumnRef: { current: null },
                pinnedRightColumnRef: { current: null },
                pinnedRowCount: 0,
                rowRef: row,
                scrollCellProps: {} as TableItemProps,
            }),
        { initialProps: 60 },
    );
    result.current.scrollToTableIndex(1, { align: 'center', followActiveRow: true });
    expect(row.viewport.scrollTop).toBe(30);
    rerender(100);
    vi.advanceTimersByTime(80);
    expect(row.viewport.scrollTop).toBe(70);
    fireEvent.scroll(row.viewport, { target: { scrollTop: 25 } });
    rerender(120);
    vi.advanceTimersByTime(80);
    expect(row.viewport.scrollTop).toBe(25);
});
