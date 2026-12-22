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
    it('keeps a black-and-white cover strictly neutral grayscale without fabricating rainbow colors', () => {
        const bwSamples = [
            { b: 12, g: 12, r: 12 },
            { b: 48, g: 50, r: 49 },
            { b: 125, g: 126, r: 124 },
            { b: 228, g: 230, r: 229 },
        ];
        const palette = extractDistinctPalette(bwSamples, '#38bdf8', 'dark');
        expect(palette).toHaveLength(4);
        for (const c of palette) {
            const spread = Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b);
            expect(spread).toBeLessThanOrEqual(8);
        }
    });

    it('extracts distinct real colors from a dual-tone blue-and-gold cover without inventing foreign hues', () => {
        const samples = [
            { b: 110, g: 48, r: 24 },
            { b: 145, g: 78, r: 38 },
            { b: 55, g: 185, r: 225 },
            { b: 175, g: 135, r: 95 },
        ];
        const palette = extractDistinctPalette(samples, '#38bdf8', 'dark');
        expect(palette).toHaveLength(4);
        // Should contain a warm gold pigment (r > b) and a cool blue pigment (b > r)
        expect(palette.some((c) => c.r - c.b > 80)).toBe(true);
        expect(palette.some((c) => c.b - c.r > 40)).toBe(true);
    });

    it('creates tonal shades of the same hue for a uniform single-color cover', () => {
        const monoBlue = Array.from({ length: 16 }, () => ({ b: 190, g: 120, r: 70 }));
        const palette = extractDistinctPalette(monoBlue, '#3b82f6', 'light');
        expect(palette).toHaveLength(4);
        for (const c of palette) {
            // Every shade must stay blue-dominant (never rotated into green/red/purple)
            expect(c.b).toBeGreaterThan(c.r);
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

    it('follows active color scheme in fullscreen and keeps dark canvas in embedded mode', () => {
        const drawnAlphas: number[] = [];
        const fillStyles: string[] = [];
        const compositeOps: string[] = [];
        const mainCtx = {
            ...createMockCtx(),
            drawImage: vi.fn(() => {
                drawnAlphas.push(mainCtx.globalAlpha);
                compositeOps.push(mainCtx.globalCompositeOperation);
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
        expect(fillStyles[0]).toBe('#f8fafc');
        expect(drawnAlphas[0]).toBeCloseTo(0.58);
        expect(compositeOps).not.toContain('multiply');
        expect(fillStyles[fillStyles.length - 1]).toBe('rgba(255, 255, 255, 0.38)');

        drawnAlphas.length = 0;
        fillStyles.length = 0;
        renderer.setState({ fullscreen: true });
        expect(fillStyles[0]).toBe('#f8fafc');
        expect(drawnAlphas[0]).toBeCloseTo(0.58);
        expect(fillStyles[fillStyles.length - 1]).toBe('rgba(255, 255, 255, 0.38)');

        drawnAlphas.length = 0;
        fillStyles.length = 0;
        renderer.setState({ colorScheme: 'dark', fullscreen: true });
        expect(fillStyles[0]).toBe('#080a10');
        expect(drawnAlphas[0]).toBeCloseTo(1);
        expect(fillStyles[fillStyles.length - 1]).toBe('rgba(8, 10, 16, 0.38)');

        drawnAlphas.length = 0;
        fillStyles.length = 0;
        renderer.setState({ colorScheme: 'light', embedded: true, fullscreen: false });
        expect(fillStyles[0]).toBe('#080a10');
        expect(drawnAlphas[0]).toBeCloseTo(1);
        expect(fillStyles[fillStyles.length - 1]).toBe('rgba(14, 16, 20, 0.32)');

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
