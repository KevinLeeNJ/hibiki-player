import type { OverlayScrollbars } from 'overlayscrollbars';

import { autoScrollForElements } from '@atlaskit/pragmatic-drag-and-drop-auto-scroll/element';
import { useOverlayScrollbars } from 'overlayscrollbars-react';
import { RefObject, useEffect } from 'react';

type PaneRef = RefObject<HTMLDivElement | null>;

// Keep the main pane vertically scrollable even when the right pane owns the visible scrollbar.
export function setPaneOverflow(viewport: HTMLElement, right = false) {
    const targetX = right ? 'hidden' : 'var(--os-viewport-overflow-x)';
    if (viewport.style.overflowX !== targetX) {
        viewport.style.overflowX = targetX;
    }
    if (
        viewport.style.getPropertyValue('overflow-y') !== 'auto' ||
        viewport.style.getPropertyPriority('overflow-y') !== 'important'
    ) {
        viewport.style.setProperty('overflow-y', 'auto', 'important');
    }
}

export function useLeftPaneAutoScroll(ref: PaneRef, count: number, drag: boolean) {
    useEffect(() => {
        const viewport = ref.current?.firstElementChild as HTMLElement | null;
        if (!drag || !count || !viewport) return;
        viewport.style.setProperty('overflow-y', 'auto');
        return autoScroll(viewport);
    }, [ref, count, drag]);
}

export function usePaneScrollbars(ref: PaneRef, rightCount: number, drag: boolean, right = false) {
    const update = (instance: OverlayScrollbars) =>
        setPaneOverflow(instance.elements().viewport, right);
    const [initialize, instance] = useOverlayScrollbars({
        defer: false,
        events: { initialized: update, updated: update },
        options: {
            overflow: {
                x: right ? 'hidden' : 'scroll',
                y: right || !rightCount ? 'scroll' : 'hidden',
            },
            paddingAbsolute: true,
            scrollbars: {
                autoHide: 'leave',
                autoHideDelay: 500,
                pointers: ['mouse', 'pen', 'touch'],
                theme: 'feishin-os-scrollbar',
            },
        },
    });
    useEffect(() => {
        const root = ref.current;
        const viewport = root?.firstElementChild as HTMLElement | null;
        if (!root || !viewport || (right && !rightCount)) return;
        initialize({ elements: { viewport }, target: root });
        if (drag) setPaneOverflow(viewport, right);
        const stop = drag ? autoScroll(viewport) : undefined;
        return () => {
            stop?.();
            if (root.isConnected && viewport.isConnected) instance()?.destroy();
        };
    }, [ref, rightCount, drag, right, initialize, instance]);
}

function autoScroll(element: HTMLElement) {
    return autoScrollForElements({
        canScroll: () => true,
        element,
        getAllowedAxis: () => 'vertical',
        getConfiguration: () => ({ maxScrollSpeed: 'fast' }),
    });
}
