// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    AMBIENT_CANVAS_HEIGHT,
    AMBIENT_CANVAS_WIDTH,
    AMBIENT_IDLE_FRAME_MS,
    clearOrbTextureCache,
    createAmbientBackdropRenderer,
} from '/@/renderer/features/home/components/liquid-glass/ambient-backdrop-canvas';

const createMockCtx = () => ({
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    drawImage: vi.fn(),
    fillRect: vi.fn(),
    fillStyle: '',
    globalAlpha: 1,
    restore: vi.fn(),
    save: vi.fn(),
});

describe('createAmbientBackdropRenderer', () => {
    let createElementSpy: undefined | { mockRestore: () => void };

    beforeEach(() => {
        clearOrbTextureCache();
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
        createElementSpy?.mockRestore();
    });

    it('reports unsupported cleanly when 2D canvas context is unavailable', () => {
        const canvas = { getContext: () => null } as unknown as HTMLCanvasElement;
        const renderer = createAmbientBackdropRenderer(canvas);
        expect(renderer.isSupported).toBe(false);
        renderer.setState({ accent: '#38bdf8' });
        renderer.dispose();
    });

    it('renders light-mode artwork at 0.9 alpha under a bright translucent veil', () => {
        const drawnAlphas: number[] = [];
        const fillStyles: string[] = [];
        const mainCtx = {
            createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
            drawImage: vi.fn(() => {
                drawnAlphas.push(mainCtx.globalAlpha);
            }),
            fillRect: vi.fn(() => {
                fillStyles.push(String(mainCtx.fillStyle));
            }),
            fillStyle: '',
            globalAlpha: 1,
            restore: vi.fn(),
            save: vi.fn(),
        };
        const orbCtx = createMockCtx();
        const realCreateElement = document.createElement.bind(document);

        createElementSpy = vi.spyOn(document, 'createElement').mockImplementation(((
            tag: string,
        ) => {
            if (tag === 'canvas') {
                return {
                    getContext: () => orbCtx,
                    height: 0,
                    width: 0,
                } as unknown as HTMLCanvasElement;
            }
            return realCreateElement(tag);
        }) as unknown as typeof document.createElement);

        const canvas = {
            getContext: () => mainCtx,
            height: 0,
            width: 0,
        } as unknown as HTMLCanvasElement;

        const cover = {
            naturalHeight: 90,
            naturalWidth: 160,
        } as unknown as HTMLImageElement;
        const renderer = createAmbientBackdropRenderer(canvas);

        renderer.setState({
            accent: '#38bdf8',
            baseImage: cover,
            colorScheme: 'light',
            paused: true,
        });
        expect(fillStyles[0]).toBe('#f1f5f9');
        expect(drawnAlphas[0]).toBeCloseTo(0.9);
        expect(fillStyles[fillStyles.length - 1]).toBe('rgba(248, 250, 252, 0.60)');

        renderer.setState({ fullscreen: true });
        expect(fillStyles[fillStyles.length - 1]).toBe('rgba(248, 250, 252, 0.66)');
        expect(drawnAlphas[drawnAlphas.length - 4]).toBeCloseTo(0.9);

        renderer.dispose();
    });

    it('sizes canvas to 160x90, paces drift at 10 FPS via setTimeout, and stops at 0 FPS when paused', () => {
        const mainCtx = createMockCtx();
        const orbCtx = createMockCtx();
        const realCreateElement = document.createElement.bind(document);

        createElementSpy = vi.spyOn(document, 'createElement').mockImplementation(((
            tag: string,
        ) => {
            if (tag === 'canvas') {
                return {
                    getContext: () => orbCtx,
                    height: 0,
                    width: 0,
                } as unknown as HTMLCanvasElement;
            }
            return realCreateElement(tag);
        }) as unknown as typeof document.createElement);

        const canvas = {
            getContext: () => mainCtx,
            height: 0,
            width: 0,
        } as unknown as HTMLCanvasElement;

        const renderer = createAmbientBackdropRenderer(canvas);
        expect(renderer.isSupported).toBe(true);
        expect(canvas.width).toBe(AMBIENT_CANVAS_WIDTH);
        expect(canvas.height).toBe(AMBIENT_CANVAS_HEIGHT);

        renderer.setState({ accent: '#38bdf8', paused: false });
        expect(mainCtx.fillRect).toHaveBeenCalledTimes(2);
        expect(orbCtx.fillRect).toHaveBeenCalledTimes(3);

        vi.advanceTimersByTime(AMBIENT_IDLE_FRAME_MS * 3);
        // 1 initial + 3 ticks = 4 frames; 2 fillRect per frame (bg + vignette)
        expect(mainCtx.fillRect).toHaveBeenCalledTimes(8);
        // Orb sprites are cached once per accent color.
        expect(orbCtx.fillRect).toHaveBeenCalledTimes(3);

        renderer.setState({ paused: true });
        const callsAtPause = mainCtx.fillRect.mock.calls.length;
        vi.advanceTimersByTime(AMBIENT_IDLE_FRAME_MS * 10);
        expect(mainCtx.fillRect).toHaveBeenCalledTimes(callsAtPause);

        renderer.dispose();
    });
});
