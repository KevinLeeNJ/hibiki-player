// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { act, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useContainerWidthTracking } from '/@/renderer/components/item-list/item-table-list/hooks/use-container-width-tracking';
import { useStickyGroupRowPositioning } from '/@/renderer/components/item-list/item-table-list/hooks/use-sticky-group-row-positioning';
import { useStickyHeaderPositioning } from '/@/renderer/components/item-list/item-table-list/hooks/use-sticky-header-positioning';

describe('real-time resize tracking hooks', () => {
    let observerCallbacks: ResizeObserverCallback[] = [];
    let rafCallbacks: FrameRequestCallback[] = [];
    let originalResizeObserver: typeof ResizeObserver;

    beforeEach(() => {
        observerCallbacks = [];
        rafCallbacks = [];
        originalResizeObserver = globalThis.ResizeObserver;

        globalThis.ResizeObserver = class {
            disconnect = vi.fn();

            observe = vi.fn();

            unobserve = vi.fn();

            constructor(cb: ResizeObserverCallback) {
                observerCallbacks.push(cb);
            }
        } as unknown as typeof ResizeObserver;

        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            rafCallbacks.push(cb);
            return rafCallbacks.length;
        });
        vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
            if (id >= 1 && id <= rafCallbacks.length) {
                rafCallbacks[id - 1] = () => {};
            }
        });
    });

    afterEach(() => {
        globalThis.ResizeObserver = originalResizeObserver;
        vi.restoreAllMocks();
    });

    const triggerResizeObservers = () => {
        for (const cb of observerCallbacks) {
            cb([], {} as ResizeObserver);
        }
    };

    const flushRaf = () => {
        const queue = rafCallbacks.splice(0, rafCallbacks.length);
        for (const cb of queue) {
            cb(performance.now());
        }
    };

    it('updates container width on the next animation frame without a 100ms debounce delay', () => {
        const setCenterWidth = vi.fn();
        const setTotalWidth = vi.fn();
        let rowEl: HTMLDivElement | null = null;
        let containerEl: HTMLDivElement | null = null;

        const TestHarness = () => {
            const containerRef = useRef<HTMLDivElement | null>(null);
            const rowRef = useRef<HTMLDivElement | null>(null);

            useContainerWidthTracking({
                autoFitColumns: true,
                containerRef,
                rowRef,
                setCenterContainerWidth: setCenterWidth,
                setTotalContainerWidth: setTotalWidth,
            });

            return (
                <div
                    ref={(el) => {
                        containerRef.current = el;
                        containerEl = el;
                    }}
                >
                    <div
                        ref={(el) => {
                            rowRef.current = el;
                            rowEl = el;
                        }}
                    />
                </div>
            );
        };

        render(<TestHarness />);

        expect(rowEl).not.toBeNull();
        expect(containerEl).not.toBeNull();

        Object.defineProperty(rowEl, 'clientWidth', { configurable: true, value: 920 });
        Object.defineProperty(containerEl, 'clientWidth', { configurable: true, value: 960 });

        setCenterWidth.mockClear();
        setTotalWidth.mockClear();

        act(() => {
            triggerResizeObservers();
            flushRaf();
        });

        expect(setCenterWidth).toHaveBeenCalledWith(920);
        expect(setTotalWidth).toHaveBeenCalledWith(960);
    });

    it('updates sticky header and sticky group row position immediately on ResizeObserver events', () => {
        let currentWidth = 1000;

        const StickyHarness = () => {
            const containerRef = useRef<HTMLDivElement | null>(null);
            const stickyHeaderRef = useRef<HTMLDivElement | null>(null);
            const stickyGroupRowRef = useRef<HTMLDivElement | null>(null);

            useStickyHeaderPositioning({
                containerRef,
                shouldShowStickyHeader: true,
                stickyHeaderRef,
            });
            useStickyGroupRowPositioning({
                containerRef,
                shouldRenderStickyGroupRow: true,
                stickyGroupRowRef,
            });

            return (
                <div
                    ref={(el) => {
                        containerRef.current = el;
                        if (el) {
                            el.getBoundingClientRect = () =>
                                ({
                                    bottom: 500,
                                    height: 500,
                                    left: 260,
                                    right: 260 + currentWidth,
                                    toJSON: () => ({}),
                                    top: 60,
                                    width: currentWidth,
                                    x: 260,
                                    y: 60,
                                }) as DOMRect;
                        }
                    }}
                >
                    <div data-testid="sticky-header" ref={stickyHeaderRef} />
                    <div data-testid="sticky-group" ref={stickyGroupRowRef} />
                </div>
            );
        };

        const { getByTestId } = render(<StickyHarness />);
        const stickyHeaderEl = getByTestId('sticky-header');
        const stickyGroupEl = getByTestId('sticky-group');

        expect(stickyHeaderEl.style.width).toBe('1000px');
        expect(stickyGroupEl.style.width).toBe('1000px');

        currentWidth = 640;

        act(() => {
            triggerResizeObservers();
            flushRaf();
        });

        expect(stickyHeaderEl.style.left).toBe('260px');
        expect(stickyHeaderEl.style.width).toBe('640px');
        expect(stickyGroupEl.style.left).toBe('260px');
        expect(stickyGroupEl.style.width).toBe('640px');
    });
});
