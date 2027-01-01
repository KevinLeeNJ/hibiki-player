import { afterEach, describe, expect, it } from 'vitest';

import {
    clearLoadedImageCache,
    getBestLoadedFallbackUrl,
    getReusableLoadedUrl,
    isImageCacheKeyFailed,
    isImageCacheKeyLoaded,
    recordFailedImage,
    recordLoadedImage,
} from '/@/shared/components/image/image-cache-registry';

describe('image-cache-registry', () => {
    afterEach(() => {
        clearLoadedImageCache();
    });

    it('tracks loaded cacheKeys and prefers highest-resolution variant for progressive fallback', () => {
        recordLoadedImage({
            assetKey: 'subsonic:srv:al-1',
            cacheKey: 'subsonic:srv:al-1:160',
            size: 160,
            url: 'https://music.example/art?id=al-1&size=160',
        });

        expect(isImageCacheKeyLoaded('subsonic:srv:al-1:160')).toBe(true);
        expect(getBestLoadedFallbackUrl('subsonic:srv:al-1', 1000)).toBe(
            'https://music.example/art?id=al-1&size=160',
        );

        recordLoadedImage({
            assetKey: 'subsonic:srv:al-1',
            cacheKey: 'subsonic:srv:al-1:360',
            size: 360,
            url: 'https://music.example/art?id=al-1&size=360',
        });

        // Fullscreen player (1000) gets 360px over 160px because 360 is higher-res.
        expect(getBestLoadedFallbackUrl('subsonic:srv:al-1', 1000)).toBe(
            'https://music.example/art?id=al-1&size=360',
        );
        // Full-res zoom modal (size undefined) also gets 360px fallback.
        expect(getBestLoadedFallbackUrl('subsonic:srv:al-1', undefined)).toBe(
            'https://music.example/art?id=al-1&size=360',
        );
        // Same-size target should not fall back to itself.
        expect(getBestLoadedFallbackUrl('subsonic:srv:al-2', 1000)).toBeUndefined();
    });

    it('reuses appropriately larger cached variants only for smaller targets', () => {
        recordLoadedImage({
            assetKey: 'subsonic:srv:al-1',
            cacheKey: 'subsonic:srv:al-1:360',
            size: 360,
            url: 'https://music.example/art?id=al-1&size=360',
        });

        // 160px table row can reuse already-loaded 360px card art with zero fetch.
        expect(getReusableLoadedUrl('subsonic:srv:al-1', 160)).toEqual({
            cacheKey: 'subsonic:srv:al-1:360',
            size: 360,
            url: 'https://music.example/art?id=al-1&size=360',
        });

        // Larger target (1000px) must NOT settle for smaller cached 360px art.
        expect(getReusableLoadedUrl('subsonic:srv:al-1', 1000)).toBeUndefined();

        clearLoadedImageCache();

        // Huge 1000px variant should NOT be reused as a 160px table thumbnail either.
        recordLoadedImage({
            assetKey: 'subsonic:srv:al-3',
            cacheKey: 'subsonic:srv:al-3:1000',
            size: 1000,
            url: 'https://music.example/art?id=al-3&size=1000',
        });
        expect(getReusableLoadedUrl('subsonic:srv:al-3', 160)).toBeUndefined();
    });

    it('clears sibling failed cacheKeys for the same assetKey once any size loads', () => {
        recordFailedImage('subsonic:srv:al-9:160');
        expect(isImageCacheKeyFailed('subsonic:srv:al-9:160')).toBe(true);

        recordLoadedImage({
            assetKey: 'subsonic:srv:al-9',
            cacheKey: 'subsonic:srv:al-9:600',
            size: 600,
            url: 'https://music.example/art?id=al-9&size=600',
        });

        expect(isImageCacheKeyFailed('subsonic:srv:al-9:160')).toBe(false);
    });
});
