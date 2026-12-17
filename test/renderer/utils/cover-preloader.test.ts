// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { clearPreloadedImageUrls, preloadImageUrls } from '/@/renderer/utils/cover-preloader';
import {
    hasActiveVisibleImageLoads,
    resetVisibleImageLoadsForTest,
    trackVisibleImageLoad,
} from '/@/shared/components/image/visible-image-priority';

describe('cover-preloader visible UI priority', () => {
    const startedUrls: string[] = [];
    let originalImage: typeof window.Image;

    beforeEach(() => {
        startedUrls.length = 0;
        clearPreloadedImageUrls();
        resetVisibleImageLoadsForTest();
        originalImage = window.Image;
        class FakeImage {
            decoding = '';
            fetchPriority = '';
            onerror: (() => void) | null = null;
            onload: (() => void) | null = null;

            get src() {
                return this._src;
            }
            set src(value: string) {
                this._src = value;
                startedUrls.push(value);
                queueMicrotask(() => this.onload?.());
            }
            private _src = '';
        }
        (window as unknown as { Image: unknown }).Image = FakeImage;
    });

    afterEach(() => {
        (window as unknown as { Image: unknown }).Image = originalImage;
        clearPreloadedImageUrls();
        resetVisibleImageLoadsForTest();
    });

    it('defers low-priority preloads while visible UI images are actively loading', () => {
        const releaseVisible = trackVisibleImageLoad();
        expect(hasActiveVisibleImageLoads()).toBe(true);

        preloadImageUrls(
            ['http://hibiki-cover.localhost/cache/?k=bg-1&u=http%3A%2F%2Fex%2F1&p=l'],
            {
                priority: 'low',
            },
        );
        expect(startedUrls).toEqual([]);

        // High-priority preloads still proceed immediately.
        preloadImageUrls(
            ['http://hibiki-cover.localhost/cache/?k=fg-1&u=http%3A%2F%2Fex%2F2&p=h'],
            {
                priority: 'high',
            },
        );
        expect(startedUrls).toEqual([
            'http://hibiki-cover.localhost/cache/?k=fg-1&u=http%3A%2F%2Fex%2F2&p=h',
        ]);

        // Once visible UI image finishes, queued low-priority preloads resume automatically.
        releaseVisible();
        expect(hasActiveVisibleImageLoads()).toBe(false);
        expect(startedUrls).toEqual([
            'http://hibiki-cover.localhost/cache/?k=fg-1&u=http%3A%2F%2Fex%2F2&p=h',
            'http://hibiki-cover.localhost/cache/?k=bg-1&u=http%3A%2F%2Fex%2F1&p=l',
        ]);
    });
});
