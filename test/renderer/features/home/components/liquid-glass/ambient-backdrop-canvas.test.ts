// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    AMBIENT_CANVAS_HEIGHT,
    AMBIENT_CANVAS_WIDTH,
    AMBIENT_IDLE_FRAME_MS,
    clearOrbTextureCache,
    createAmbientBackdropRenderer,
    extractDistinctPalette,
} from '/@/renderer/features/home/components/liquid-glass/ambient-backdrop-canvas';

const createMockCtx = () => ({
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    drawImage: vi.fn(),
    fillRect: vi.fn(),
    fillStyle: '',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    restore: vi.fn(),
    rotate: vi.fn(),
    save: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
});

describe('extractDistinctPalette', () => {
    it('guarantees 4 clearly separated pigment colors even for a monochromatic cover', () => {
        const monoBlue = Array.from({ length: 16 }, () => ({ b: 190, g: 120, r: 70 }));
        const palette = extractDistinctPalette(monoBlue, '#3b82f6', 'light');
        expect(palette).toHaveLength(4);
        for (let i = 0; i < palette.length; i += 1) {
            for (let j = i + 1; j < palette.length; j += 1) {
                const dr = palette[i].r - palette[j].r;
                const dg = palette[i].g - palette[j].g;
                const db = palette[i].b - palette[j].b;
                const dist = Math.sqrt(dr * dr + dg * dg + db * db);
                expect(dist).toBeGreaterThan(60);
            }
        }
    });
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

    it('renders light-mode flowing artwork at 0.9 primary alpha under a clean veil', () => {
        const drawnAlphas: number[] = [];
        const fillStyles: string[] = [];
        const mainCtx = {
            ...createMockCtx(),
            drawImage: vi.fn(() => {
                drawnAlphas.push(mainCtx.globalAlpha);
            }),
            fillRect: vi.fn(() => {
                fillStyles.push(String(mainCtx.fillStyle));
            }),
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
            naturalHeight: 135,
            naturalWidth: 240,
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
        expect(fillStyles[fillStyles.length - 1]).toBe('rgba(248, 250, 252, 0.30)');

        renderer.setState({ fullscreen: true });
        expect(fillStyles[fillStyles.length - 1]).toBe('rgba(248, 250, 252, 0.34)');

        renderer.dispose();
    });

    it('animates swirling pigment plumes while playing and stops at 0 FPS when paused', () => {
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
        // 4 distinct pigment plume sprites cached once for the palette
        expect(orbCtx.fillRect).toHaveBeenCalledTimes(4);
        const initialTranslate = [...mainCtx.translate.mock.calls[0]];

        vi.advanceTimersByTime(AMBIENT_IDLE_FRAME_MS * 3);
        // 1 initial + 3 ticks = 4 frames; 2 fillRect per frame (bg + veil)
        expect(mainCtx.fillRect).toHaveBeenCalledTimes(8);
        // Sprites remain cached without regeneration
        expect(orbCtx.fillRect).toHaveBeenCalledTimes(4);
        // Paint plume coordinates visibly drift over time
        const latestTranslate =
            mainCtx.translate.mock.calls[mainCtx.translate.mock.calls.length - 5];
        expect(latestTranslate).not.toEqual(initialTranslate);

        renderer.setState({ paused: true });
        const callsAtPause = mainCtx.fillRect.mock.calls.length;
        vi.advanceTimersByTime(AMBIENT_IDLE_FRAME_MS * 10);
        expect(mainCtx.fillRect).toHaveBeenCalledTimes(callsAtPause);

        renderer.dispose();
    });
});
