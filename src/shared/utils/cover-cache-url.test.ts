import { describe, expect, it } from 'vitest';

import {
    buildLocalCoverCacheUrl,
    COVER_PROTOCOL,
    parseLocalCoverCacheUrl,
} from './cover-cache-url';

describe('cover-cache-url', () => {
    it('round-trips supported cover art URLs through hibiki-cover protocol', () => {
        const rawUrl = 'https://music.example/rest/getCoverArt.view?id=al-1&size=160';
        const cacheKey = 'subsonic:srv-1::al-1:160';

        const wrapped = buildLocalCoverCacheUrl(rawUrl, cacheKey);
        expect(wrapped.startsWith(`${COVER_PROTOCOL}://cache/`)).toBe(true);

        const parsed = parseLocalCoverCacheUrl(wrapped);
        expect(parsed).toEqual({ cacheKey, targetUrl: rawUrl });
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
});
