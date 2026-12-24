// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useRowInteractionDelegate } from '/@/renderer/components/item-list/item-table-list/hooks/use-row-interaction-delegate';

describe('useRowInteractionDelegate', () => {
    afterEach(() => {
        cleanup();
        vi.restoreAllMocks();
    });

    it('clears previously hovered rows even when pointer moves rapidly across multiple rows', () => {
        const frames: FrameRequestCallback[] = [];
        vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
            frames.push(cb);
            return frames.length;
        });
        vi.stubGlobal('cancelAnimationFrame', vi.fn());

        const root = document.createElement('div');
        const rowA = document.createElement('div');
        rowA.setAttribute('data-row-index', '1');
        rowA.setAttribute('data-row-hovered', 'true');
        const rowB = document.createElement('div');
        rowB.setAttribute('data-row-index', '2');
        const rowC = document.createElement('div');
        rowC.setAttribute('data-row-index', '3');
        root.append(rowA, rowB, rowC);
        document.body.append(root);

        const ref = { current: root };
        const { unmount } = renderHook(() =>
            useRowInteractionDelegate({ containerRef: ref, enableRowHoverHighlight: true }),
        );

        rowB.dispatchEvent(new Event('pointerover', { bubbles: true }));
        rowC.dispatchEvent(new Event('pointerover', { bubbles: true }));
        frames.shift()?.(0);

        expect(rowA.hasAttribute('data-row-hovered')).toBe(false);
        expect(rowB.hasAttribute('data-row-hovered')).toBe(false);
        expect(rowC.getAttribute('data-row-hovered')).toBe('true');

        root.dispatchEvent(new Event('pointerleave'));
        expect(rowC.hasAttribute('data-row-hovered')).toBe(false);

        rowB.dispatchEvent(new Event('pointerover', { bubbles: true }));
        frames.shift()?.(0);
        expect(rowB.getAttribute('data-row-hovered')).toBe('true');

        window.dispatchEvent(new Event('blur'));
        expect(rowB.hasAttribute('data-row-hovered')).toBe(false);

        unmount();
        root.remove();
    });
});
