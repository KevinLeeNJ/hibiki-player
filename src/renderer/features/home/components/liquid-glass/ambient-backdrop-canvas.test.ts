// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    AMBIENT_CANVAS_HEIGHT,
    AMBIENT_CANVAS_WIDTH,
    AMBIENT_IDLE_FRAME_MS,
    createAmbientBackdropRenderer,
} from './ambient-backdrop-canvas';

describe('createAmbientBackdropRenderer', () => {
    let rafCallbacks: Array<(time: number) => void> = [];
    let originalRaf: typeof requestAnimationFrame;
    let originalCancelRaf: typeof cancelAnimationFrame;

    beforeEach(() => {
        vi.useFakeTimers();
        rafCallbacks = [];
        originalRaf = globalThis.requestAnimationFrame;
        originalCancelRaf = globalThis.cancelAnimationFrame;

        globalThis.requestAnimationFrame = vi.fn((cb: (time: number) => void) => {
            rafCallbacks.push(cb);
            return rafCallbacks.length;
        });
        globalThis.cancelAnimationFrame = vi.fn((id: number) => {
            if (id >= 1 && id <= rafCallbacks.length) {
                rafCallbacks[id - 1] = () => {};
            }
        });
    });

    afterEach(() => {
        vi.useRealTimers();
        globalThis.requestAnimationFrame = originalRaf;
        globalThis.cancelAnimationFrame = originalCancelRaf;
    });

    const createMockCanvas = () => {
        const fillRect = vi.fn();
        const arc = vi.fn();
        const beginPath = vi.fn();
        const fill = vi.fn();
        const createRadialGradient = vi.fn(() => ({ addColorStop: vi.fn() }));
        const ctx = {
            arc,
            beginPath,
            createRadialGradient,
            drawImage: vi.fn(),
            fill,
            fillRect,
            fillStyle: '',
            globalAlpha: 1,
            restore: vi.fn(),
            save: vi.fn(),
        };

        const canvas = {
            getContext: () => ctx,
            height: 0,
            width: 0,
        } as unknown as HTMLCanvasElement;

        return { canvas, fillRect };
    };

    it('returns isSupported: false cleanly when 2D canvas context is unavailable', () => {
        const canvas = {
            getContext: () => null,
            height: 0,
            width: 0,
        } as unknown as HTMLCanvasElement;
        const renderer = createAmbientBackdropRenderer(canvas);
        expect(renderer.isSupported).toBe(false);
        expect(() => renderer.setState({ paused: false })).not.toThrow();
        expect(() => renderer.dispose()).not.toThrow();
    });

    it('throttles idle rendering to 20 FPS (50ms) and stops scheduling when paused or disposed', () => {
        const { canvas, fillRect } = createMockCanvas();
        const renderer = createAmbientBackdropRenderer(canvas);

        expect(renderer.isSupported).toBe(true);
        expect(canvas.width).toBe(AMBIENT_CANVAS_WIDTH);
        expect(canvas.height).toBe(AMBIENT_CANVAS_HEIGHT);

        renderer.setState({ paused: false });
        expect(fillRect).toHaveBeenCalledTimes(2); // background + vignette

        vi.advanceTimersByTime(AMBIENT_IDLE_FRAME_MS - 1);
        expect(rafCallbacks).toHaveLength(0);

        vi.advanceTimersByTime(1);
        expect(rafCallbacks).toHaveLength(1);
        rafCallbacks[0](100);
        expect(fillRect).toHaveBeenCalledTimes(4);

        // Pausing stops further scheduling.
        renderer.setState({ paused: true });
        vi.advanceTimersByTime(AMBIENT_IDLE_FRAME_MS * 3);
        expect(rafCallbacks).toHaveLength(1);

        // Resuming and then disposing stops scheduling.
        renderer.setState({ paused: false });
        renderer.dispose();
        vi.advanceTimersByTime(AMBIENT_IDLE_FRAME_MS * 3);
        expect(rafCallbacks).toHaveLength(1);
    });
});
