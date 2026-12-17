import { describe, expect, it } from 'vitest';

import {
    applyCoverArtCacheHeaders,
    COVER_ART_CACHE_CONTROL,
    isCoverArtUrl,
} from '/@/main/features/core/image-cache-headers';

describe('isCoverArtUrl', () => {
    it('matches Subsonic, Navidrome, and Jellyfin cover art endpoints', () => {
        expect(isCoverArtUrl('https://music.example/rest/getCoverArt.view?id=al-1&size=300')).toBe(
            true,
        );
        expect(isCoverArtUrl('https://music.example/rest/getCoverArt?id=al-1')).toBe(true);
        expect(isCoverArtUrl('https://music.example/api/artwork/al-1?size=300')).toBe(true);
        expect(isCoverArtUrl('https://jf.example/Items/123/Images/Primary?fillWidth=300')).toBe(
            true,
        );
    });

    it('rejects non-cover endpoints and non-http URLs', () => {
        expect(isCoverArtUrl('https://music.example/rest/stream.view?id=tr-1')).toBe(false);
        expect(isCoverArtUrl('https://music.example/api/album')).toBe(false);
        expect(isCoverArtUrl('file:///C:/cover.jpg')).toBe(false);
        expect(isCoverArtUrl('')).toBe(false);
    });
});

describe('applyCoverArtCacheHeaders', () => {
    it('adds long cache headers and strips no-cache directives for 200 OK image cover art', () => {
        const result = applyCoverArtCacheHeaders(
            {
                statusCode: 200,
                url: 'https://music.example/rest/getCoverArt.view?id=1',
            },
            {
                'cache-control': ['no-cache, max-age=0'],
                'content-type': ['image/jpeg'],
                expires: ['Thu, 01 Jan 1970 00:00:00 GMT'],
                pragma: ['no-cache'],
            },
        );

        expect(result['Cache-Control']).toEqual([COVER_ART_CACHE_CONTROL]);
        expect(result['cache-control']).toBeUndefined();
        expect(result.pragma).toBeUndefined();
        expect(result.expires).toBeUndefined();
        expect(result['content-type']).toEqual(['image/jpeg']);
    });

    it('preserves existing cache-control when max-age is already >= 1 day', () => {
        const original = {
            'Cache-Control': ['public, max-age=31536000, immutable'],
            'Content-Type': ['image/webp'],
        };
        const result = applyCoverArtCacheHeaders(
            {
                statusCode: 200,
                url: 'https://music.example/rest/getCoverArt.view?id=1',
            },
            original,
        );

        expect(result).toBe(original);
    });

    it('strips cache-busting Vary: * and Vary: Origin, Authorization headers', () => {
        const starResult = applyCoverArtCacheHeaders(
            {
                statusCode: 200,
                url: 'https://jf.example/Items/123/Images/Primary',
            },
            {
                'Cache-Control': ['public, max-age=31536000'],
                'Content-Type': ['image/webp'],
                Vary: ['*'],
            },
        );
        expect(starResult.Vary).toBeUndefined();
        expect(starResult['Cache-Control']).toEqual(['public, max-age=31536000']);

        const authResult = applyCoverArtCacheHeaders(
            {
                statusCode: 200,
                url: 'https://jf.example/Items/123/Images/Primary',
            },
            {
                'Content-Type': ['image/jpeg'],
                Vary: ['Origin, Authorization'],
            },
        );
        expect(authResult.Vary).toBeUndefined();
        expect(authResult['Cache-Control']).toEqual([COVER_ART_CACHE_CONTROL]);
    });

    it('leaves non-200, non-image, and non-cover responses untouched', () => {
        const headers = { 'content-type': ['image/png'] };
        expect(
            applyCoverArtCacheHeaders(
                { statusCode: 404, url: 'https://music.example/rest/getCoverArt.view?id=1' },
                headers,
            ),
        ).toBe(headers);
        expect(
            applyCoverArtCacheHeaders(
                { statusCode: 200, url: 'https://music.example/rest/getSong.view?id=1' },
                headers,
            ),
        ).toBe(headers);
        const jsonHeaders = { 'content-type': ['application/json'] };
        expect(
            applyCoverArtCacheHeaders(
                { statusCode: 200, url: 'https://music.example/rest/getCoverArt.view?id=1' },
                jsonHeaders,
            ),
        ).toBe(jsonHeaders);
    });
});
