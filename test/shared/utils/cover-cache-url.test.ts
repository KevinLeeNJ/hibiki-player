import { describe, expect, it } from 'vitest';

import {
    buildLocalCoverCacheUrl,
    buildLocalLibraryCoverUrl,
    COVER_PROTOCOL,
    COVER_SIZE_FULL,
    COVER_SIZE_THUMB,
    getLocalCoverCacheBaseUrl,
    normalizeCoverSize,
    parseLocalCoverCacheUrl,
} from '/@/shared/utils/cover-cache-url';

describe('cover-cache-url', () => {
    it('round-trips supported cover art URLs through hibiki-cover protocol', () => {
        const rawUrl = 'https://music.example/rest/getCoverArt.view?id=al-1&size=160';
        const cacheKey = 'subsonic:srv-1::al-1:160';

        const wrapped = buildLocalCoverCacheUrl(rawUrl, cacheKey);
        expect(wrapped.startsWith(`${COVER_PROTOCOL}://localhost/cache/`)).toBe(true);

        const parsed = parseLocalCoverCacheUrl(wrapped);
        expect(parsed).toEqual({ cacheKey, targetUrl: rawUrl });
    });

    it('builds and parses runtime-specific URLs for Tauri Windows and macOS/Linux', () => {
        const rawUrl = 'https://music.example/rest/getCoverArt.view?id=al-2&size=300';
        const cacheKey = 'subsonic:srv-1::al-2:300';

        expect(getLocalCoverCacheBaseUrl()).toBe(`${COVER_PROTOCOL}://localhost/cache/`);
        expect(getLocalCoverCacheBaseUrl({ host: 'tauri', isWindows: true })).toBe(
            `http://${COVER_PROTOCOL}.localhost/cache/`,
        );
        expect(getLocalCoverCacheBaseUrl({ host: 'tauri', isWindows: false })).toBe(
            `${COVER_PROTOCOL}://localhost/cache/`,
        );

        const winTauriUrl = buildLocalCoverCacheUrl(rawUrl, cacheKey, {
            host: 'tauri',
            isWindows: true,
        });
        expect(winTauriUrl.startsWith(`http://${COVER_PROTOCOL}.localhost/cache/?`)).toBe(true);
        expect(parseLocalCoverCacheUrl(winTauriUrl)).toEqual({ cacheKey, targetUrl: rawUrl });

        const macTauriUrl = buildLocalCoverCacheUrl(rawUrl, cacheKey, {
            host: 'tauri',
            isWindows: false,
        });
        expect(macTauriUrl.startsWith(`${COVER_PROTOCOL}://localhost/cache/?`)).toBe(true);
        expect(parseLocalCoverCacheUrl(macTauriUrl)).toEqual({ cacheKey, targetUrl: rawUrl });

        const highUrl = buildLocalCoverCacheUrl(
            rawUrl,
            cacheKey,
            { host: 'tauri', isWindows: true },
            'high',
        );
        expect(new URL(highUrl).searchParams.get('p')).toBe('h');
        expect(parseLocalCoverCacheUrl(highUrl)).toEqual({ cacheKey, targetUrl: rawUrl });

        const lowUrl = buildLocalCoverCacheUrl(
            rawUrl,
            cacheKey,
            { host: 'tauri', isWindows: true },
            'low',
        );
        expect(new URL(lowUrl).searchParams.get('p')).toBe('l');
        expect(parseLocalCoverCacheUrl(lowUrl)).toEqual({ cacheKey, targetUrl: rawUrl });
    });

    it('leaves non-cover URLs untouched and rejects invalid protocol URLs', () => {
        const streamUrl = 'https://music.example/rest/stream.view?id=sg-1';
        expect(buildLocalCoverCacheUrl(streamUrl, 'k1')).toBe(streamUrl);

        expect(
            parseLocalCoverCacheUrl(
                'hibiki-cover://cache/?k=x&u=https%3A%2F%2Fmusic.example%2Frest%2Fstream.view',
            ),
        ).toBeNull();
        expect(
            parseLocalCoverCacheUrl('https://music.example/rest/getCoverArt.view?id=1'),
        ).toBeNull();
    });

    it('builds runtime-specific URLs for local library cover IDs', () => {
        expect(buildLocalLibraryCoverUrl('cv-abc123', { host: 'tauri', isWindows: true })).toBe(
            `http://${COVER_PROTOCOL}.localhost/local/cv-abc123`,
        );
        expect(buildLocalLibraryCoverUrl('cv-abc123', { host: 'tauri', isWindows: false })).toBe(
            `${COVER_PROTOCOL}://localhost/local/cv-abc123`,
        );
    });

    it('accepts trusted HTTPS streaming CDN image URLs and rejects HTTP ones', () => {
        const netease = 'https://p1.music.126.net/abc/123.jpg';
        const wrapped = buildLocalCoverCacheUrl(netease, 'meta:wy:1', {
            host: 'tauri',
            isWindows: true,
        });
        expect(parseLocalCoverCacheUrl(wrapped)).toEqual({
            cacheKey: 'meta:wy:1',
            targetUrl: netease,
        });
        const insecure = 'http://p1.music.126.net/abc/123.jpg';
        expect(buildLocalCoverCacheUrl(insecure, 'meta:wy:2')).toBe(insecure);

        const fanart = 'https://assets.fanart.tv/fanart/music/123/artistthumb/a.jpg';
        expect(parseLocalCoverCacheUrl(buildLocalCoverCacheUrl(fanart, 'meta:artist:a'))).toEqual({
            cacheKey: 'meta:artist:a',
            targetUrl: fanart,
        });
        const deezer = 'https://e-cdns-images.dzcdn.net/images/artist/abc/500x500.jpg';
        expect(parseLocalCoverCacheUrl(buildLocalCoverCacheUrl(deezer, 'meta:artist:b'))).toEqual({
            cacheKey: 'meta:artist:b',
            targetUrl: deezer,
        });
    });

    it('normalizes display sizes into two canonical tiers (360 / 1000)', () => {
        expect(normalizeCoverSize(undefined)).toBeUndefined();
        expect(normalizeCoverSize(0)).toBeUndefined();
        expect(normalizeCoverSize(160)).toBe(COVER_SIZE_THUMB);
        expect(normalizeCoverSize(360)).toBe(COVER_SIZE_THUMB);
        expect(normalizeCoverSize(600)).toBe(COVER_SIZE_THUMB);
        expect(normalizeCoverSize(601)).toBe(COVER_SIZE_FULL);
        expect(normalizeCoverSize(1000)).toBe(COVER_SIZE_FULL);
    });
});
