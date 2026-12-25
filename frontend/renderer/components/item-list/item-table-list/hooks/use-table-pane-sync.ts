import type { TableScrollShadowStore } from '/@/renderer/components/item-list/item-table-list/table-scroll-shadow-store';

import throttle from 'lodash/throttle';
import { useEffect } from 'react';

import { setPaneOverflow, useLeftPaneAutoScroll, usePaneScrollbars } from './use-pane-scrollbars';

import { ItemListStateActions } from '/@/renderer/components/item-list/helpers/item-list-state';

const getPaneScrollViewport = (ref: React.RefObject<HTMLDivElement | null>) =>
    ref.current?.firstElementChild as HTMLDivElement | undefined;

const getPaneElements = ({
    pinnedLeftColumnRef,
    pinnedRightColumnRef,
    pinnedRowRef,
    rowRef,
}: {
    pinnedLeftColumnRef: React.RefObject<HTMLDivElement | null>;
    pinnedRightColumnRef: React.RefObject<HTMLDivElement | null>;
    pinnedRowRef: React.RefObject<HTMLDivElement | null>;
    rowRef: React.RefObject<HTMLDivElement | null>;
}) => ({
    header: getPaneScrollViewport(pinnedRowRef),
    pinnedLeft: getPaneScrollViewport(pinnedLeftColumnRef),
    pinnedRight: getPaneScrollViewport(pinnedRightColumnRef),
    row: getPaneScrollViewport(rowRef),
});

type Panes = ReturnType<typeof getPaneElements>;

function syncPane(
    source: HTMLElement,
    { header, pinnedLeft, pinnedRight, row }: Panes,
    hasRight: boolean,
) {
    if (!row) return;
    const horizontal = { behavior: 'instant', left: source.scrollLeft } as const;
    const vertical = { behavior: 'instant', top: source.scrollTop } as const;
    if (source === header) {
        row.scrollTo(horizontal);
    } else if (source === row) {
        header?.scrollTo(horizontal);
        if (!hasRight || !pinnedRight) pinnedLeft?.scrollTo(vertical);
        pinnedRight?.scrollTo(vertical);
    } else if (source === pinnedLeft) {
        (hasRight && pinnedRight ? pinnedRight : row).scrollTo(vertical);
    } else if (source === pinnedRight) {
        if (hasRight) setPaneOverflow(row);
        row.scrollTo(vertical);
        if (row.scrollTop !== vertical.top) row.scrollTop = vertical.top;
        pinnedLeft?.scrollTo(vertical);
    }
}

function watchHeights(resolve: () => Panes, hasRight: boolean) {
    const sync = () => {
        const { pinnedLeft, pinnedRight, row } = resolve();
        if (!row) return;
        if (hasRight) setPaneOverflow(row);
        const height = Math.max(
            row.scrollHeight,
            pinnedLeft?.scrollHeight ?? 0,
            pinnedRight?.scrollHeight ?? 0,
        );
        if (!height) return;
        for (const pane of [pinnedLeft, pinnedRight, row.scrollHeight ? row : null]) {
            if (pane && pane.style.height !== height + 'px') pane.style.height = height + 'px';
        }
    };
    const timer = setTimeout(sync, 0);
    let frame: null | number = null;
    const observer = new ResizeObserver(() => {
        if (frame !== null) return;
        frame = requestAnimationFrame(() => {
            frame = null;
            sync();
        });
    });
    const { pinnedLeft, pinnedRight, row } = resolve();
    for (const pane of [row, pinnedLeft, pinnedRight]) if (pane) observer.observe(pane);
    return () => {
        clearTimeout(timer);
        if (frame !== null) cancelAnimationFrame(frame);
        observer.disconnect();
    };
}

function watchScroll(resolve: () => Panes, hasRight: boolean, onEnd: (offset: number) => void) {
    const timers = new Map<HTMLElement, ReturnType<typeof setTimeout>>();
    const panes = Object.values(resolve());
    const scroll = (event: Event) => {
        const source = event.currentTarget as HTMLElement;
        clearTimeout(timers.get(source));
        timers.set(
            source,
            setTimeout(() => {
                const { pinnedRight, row } = resolve();
                const host = hasRight && pinnedRight ? pinnedRight : row;
                if (host) onEnd(host.scrollTop);
                timers.delete(source);
            }, 150),
        );
        syncPane(source, resolve(), hasRight);
    };
    for (const pane of panes) pane?.addEventListener('scroll', scroll);
    return () => {
        for (const pane of panes) pane?.removeEventListener('scroll', scroll);
        for (const timer of timers.values()) clearTimeout(timer);
    };
}

export const useTablePaneSync = ({
    enableDrag,
    enableDragScroll,
    handleRef,
    onScrollEndRef,
    pinnedLeftColumnCount,
    pinnedLeftColumnRef,
    pinnedRightColumnCount,
    pinnedRightColumnRef,
    pinnedRowRef,
    rowRef,
    scrollContainerRef,
    scrollShadowStore,
    scrollSyncKey,
}: {
    enableDrag: boolean | undefined;
    enableDragScroll: boolean | undefined;
    handleRef: React.RefObject<null | { internalState: ItemListStateActions }>;
    onScrollEndRef: React.RefObject<
        ((offset: number, internalState: ItemListStateActions) => void) | undefined
    >;
    pinnedLeftColumnCount: number;
    pinnedLeftColumnRef: React.RefObject<HTMLDivElement | null>;
    pinnedRightColumnCount: number;
    pinnedRightColumnRef: React.RefObject<HTMLDivElement | null>;
    pinnedRowRef: React.RefObject<HTMLDivElement | null>;
    rowRef: React.RefObject<HTMLDivElement | null>;
    scrollContainerRef: React.RefObject<HTMLDivElement | null>;
    scrollShadowStore: TableScrollShadowStore;
    scrollSyncKey: string;
}) => {
    const drag = !!enableDrag && !!enableDragScroll;
    usePaneScrollbars(scrollContainerRef, pinnedRightColumnCount, drag);
    useLeftPaneAutoScroll(pinnedLeftColumnRef, pinnedLeftColumnCount, drag);
    usePaneScrollbars(pinnedRightColumnRef, pinnedRightColumnCount, drag, true);

    useEffect(() => {
        const resolve = () =>
            getPaneElements({ pinnedLeftColumnRef, pinnedRightColumnRef, pinnedRowRef, rowRef });
        const hasRight = pinnedRightColumnCount > 0;
        let cleanup: (() => void) | undefined;
        const setup = () => {
            const { pinnedRight, row } = resolve();
            if (row && hasRight) setPaneOverflow(row);
            // Wait until the main viewport can follow the right scrollbar.
            if (
                !row ||
                !row.scrollHeight ||
                (hasRight &&
                    (!pinnedRight ||
                        pinnedRight.scrollHeight <= pinnedRight.clientHeight ||
                        row.scrollHeight <= row.clientHeight ||
                        getComputedStyle(row).overflowY === 'visible'))
            ) {
                frame = requestAnimationFrame(setup);
                return;
            }
            const stopHeights = watchHeights(resolve, hasRight);
            const stopScroll = watchScroll(resolve, hasRight, (offset) =>
                onScrollEndRef.current?.(
                    offset,
                    handleRef.current?.internalState as ItemListStateActions,
                ),
            );
            cleanup = () => {
                stopHeights();
                stopScroll();
            };
        };
        let frame = requestAnimationFrame(() => {
            frame = requestAnimationFrame(setup);
        });
        return () => {
            cancelAnimationFrame(frame);
            cleanup?.();
        };
    }, [
        handleRef,
        onScrollEndRef,
        pinnedLeftColumnCount,
        pinnedLeftColumnRef,
        pinnedRightColumnCount,
        pinnedRightColumnRef,
        pinnedRowRef,
        rowRef,
        scrollSyncKey,
    ]);

    // Handle left and right shadow visibility based on horizontal scroll
    useEffect(() => {
        const row = rowRef.current?.childNodes[0] as HTMLDivElement;

        if (!row) {
            const timeout = setTimeout(() => {
                scrollShadowStore.setSnapshot({
                    showLeftShadow: false,
                    showRightShadow: false,
                });
            }, 0);

            return () => clearTimeout(timeout);
        }

        const checkScrollPosition = throttle(() => {
            const scrollLeft = row.scrollLeft;
            const maxScrollLeft = row.scrollWidth - row.clientWidth;

            scrollShadowStore.setSnapshot({
                showLeftShadow: pinnedLeftColumnCount > 0 && scrollLeft > 0,
                showRightShadow: pinnedRightColumnCount > 0 && scrollLeft < maxScrollLeft,
            });
        }, 50);

        checkScrollPosition();

        row.addEventListener('scroll', checkScrollPosition, { passive: true });

        return () => {
            checkScrollPosition.cancel();
            row.removeEventListener('scroll', checkScrollPosition);
        };
    }, [pinnedLeftColumnCount, pinnedRightColumnCount, rowRef, scrollShadowStore]);
};
