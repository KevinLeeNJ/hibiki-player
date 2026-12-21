// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    externalLinks: {
        bilibili: false,
        externalLinks: true,
        kugou: false,
        kuwo: false,
        lastFM: false,
        listenBrainz: false,
        migu: false,
        musicBrainz: false,
        nativeSpotify: false,
        netease: true,
        qobuz: false,
        qqMusic: false,
        spotify: false,
    },
    getItemImageRequest: vi.fn(),
    hasMetadataBridge: true,
}));

vi.mock('/@/renderer/components/item-image/item-image', () => ({
    getItemImageRequest: (args: unknown) => mocks.getItemImageRequest(args),
}));

vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => (mocks.hasMetadataBridge ? { hostBridge: { metadata: {} } } : null),
}));

vi.mock('/@/renderer/store', () => ({
    useSettingsStore: {
        getState: () => ({
            general: mocks.externalLinks,
        }),
    },
}));

import {
    clearPreloadedImageUrls,
    preloadImageUrls,
    preloadItemImages,
} from '/@/renderer/utils/cover-preloader';
import {
    hasActiveVisibleImageLoads,
    resetVisibleImageLoadsForTest,
    trackVisibleImageLoad,
} from '/@/shared/components/image/visible-image-priority';
import { LibraryItem } from '/@/shared/types/domain-types';

describe('cover-preloader visible UI priority', () => {
    const startedUrls: string[] = [];
    let originalImage: typeof window.Image;

    beforeEach(() => {
        startedUrls.length = 0;
        mocks.getItemImageRequest.mockReset();
        mocks.hasMetadataBridge = true;
        mocks.externalLinks.externalLinks = true;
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

        preloadImageUrls(
            ['http://hibiki-cover.localhost/cache/?k=fg-1&u=http%3A%2F%2Fex%2F2&p=h'],
            {
                priority: 'high',
            },
        );
        expect(startedUrls).toEqual([
            'http://hibiki-cover.localhost/cache/?k=fg-1&u=http%3A%2F%2Fex%2F2&p=h',
        ]);

        releaseVisible();
        expect(hasActiveVisibleImageLoads()).toBe(false);
        expect(startedUrls).toEqual([
            'http://hibiki-cover.localhost/cache/?k=fg-1&u=http%3A%2F%2Fex%2F2&p=h',
            'http://hibiki-cover.localhost/cache/?k=bg-1&u=http%3A%2F%2Fex%2F1&p=l',
        ]);
    });

    it('skips non-uploaded artists when external metadata enrichment is active', () => {
        mocks.getItemImageRequest.mockImplementation((args: { id?: string }) => ({
            cacheKey: args.id,
            url: `http://hibiki-cover.localhost/cache/?k=${args.id}`,
        }));

        preloadItemImages(
            [
                { _itemType: LibraryItem.ALBUM_ARTIST, imageId: 'ar-1', uploadedImage: false },
                {
                    _itemType: LibraryItem.ALBUM_ARTIST,
                    imageId: 'ar-uploaded',
                    uploadedImage: true,
                },
                { _itemType: LibraryItem.ALBUM, imageId: 'al-1' },
            ],
            LibraryItem.ALBUM_ARTIST,
            'itemCard',
            10,
            { priority: 'high' },
        );

        expect(mocks.getItemImageRequest).toHaveBeenCalledTimes(2);
        expect(mocks.getItemImageRequest).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'ar-uploaded' }),
        );
        expect(mocks.getItemImageRequest).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'al-1' }),
        );
    });
});
