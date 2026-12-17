// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    clearPreblurArtworkCache,
    preblurArtwork,
} from '/@/renderer/features/home/components/liquid-glass/preblur-artwork';

describe('preblurArtwork', () => {
    const originalImage = globalThis.Image;
    let createElementSpy: undefined | { mockRestore: () => void };
    let loadCount = 0;

    beforeEach(() => {
        clearPreblurArtworkCache();
        loadCount = 0;
    });

    afterEach(() => {
        globalThis.Image = originalImage;
        createElementSpy?.mockRestore();
    });

    const setupCanvasAndImage = (opts: { failLoad?: boolean; noContext?: boolean } = {}) => {
        const drawImage = vi.fn();
        const toDataURL = vi.fn(() => 'data:image/png;base64,abc123');
        const ctx = opts.noContext ? null : { drawImage, filter: '' };
        const origCreateElement = document.createElement.bind(document);

        createElementSpy = vi.spyOn(document, 'createElement').mockImplementation(((
            tag: string,
        ) => {
            if (tag === 'canvas') {
                return {
                    getContext: () => ctx,
                    height: 0,
                    toDataURL,
                    width: 0,
                } as unknown as HTMLCanvasElement;
            }
            return origCreateElement(tag);
        }) as unknown as typeof document.createElement);

        globalThis.Image = class MockImage {
            crossOrigin = '';
            onerror: (() => void) | null = null;
            onload: (() => void) | null = null;

            set src(_value: string) {
                loadCount += 1;
                queueMicrotask(() => {
                    if (opts.failLoad) {
                        this.onerror?.();
                    } else {
                        this.onload?.();
                    }
                });
            }
        } as unknown as typeof Image;

        return { ctx, drawImage, toDataURL };
    };

    it('caches pre-blurred artwork by (scheme, src) and deduplicates concurrent requests', async () => {
        const { drawImage } = setupCanvasAndImage();

        const [first, second] = await Promise.all([
            preblurArtwork('https://example.test/cover.jpg', 'dark'),
            preblurArtwork('https://example.test/cover.jpg', 'dark'),
        ]);

        expect(first).toBe('data:image/png;base64,abc123');
        expect(second).toBe('data:image/png;base64,abc123');
        expect(loadCount).toBe(1);
        expect(drawImage).toHaveBeenCalledTimes(1);

        const cachedHit = await preblurArtwork('https://example.test/cover.jpg', 'dark');
        expect(cachedHit).toBe('data:image/png;base64,abc123');
        expect(loadCount).toBe(1);

        // Different scheme triggers a separate cache entry.
        await preblurArtwork('https://example.test/cover.jpg', 'light');
        expect(loadCount).toBe(2);
    });

    it('evicts the oldest entry when exceeding 12 cached entries', async () => {
        setupCanvasAndImage();

        for (let i = 0; i < 13; i += 1) {
            await preblurArtwork(`https://example.test/cover-${i}.jpg`, 'dark');
        }
        expect(loadCount).toBe(13);

        //cover-12 is still cached
        await preblurArtwork('https://example.test/cover-12.jpg', 'dark');
        expect(loadCount).toBe(13);

        //cover-0 was evicted so it must reload
        await preblurArtwork('https://example.test/cover-0.jpg', 'dark');
        expect(loadCount).toBe(14);
    });

    it('applies a brighter luminous filter for light-mode artwork', async () => {
        const { ctx } = setupCanvasAndImage();

        await preblurArtwork('https://example.test/light-cover.jpg', 'light');

        expect(ctx?.filter).toBe('blur(14px) saturate(170%) brightness(1.18)');
    });

    it('returns null gracefully when 2D canvas context is unavailable or image fails to load', async () => {
        setupCanvasAndImage({ noContext: true });
        expect(await preblurArtwork('https://example.test/no-ctx.jpg', 'dark')).toBeNull();

        createElementSpy?.mockRestore();
        setupCanvasAndImage({ failLoad: true });
        expect(await preblurArtwork('https://example.test/broken.jpg', 'dark')).toBeNull();
    });
});
