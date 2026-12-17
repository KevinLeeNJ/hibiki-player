import { describe, expect, it, vi } from 'vitest';

import { CoverArtCache } from '/@/main/features/core/cover-art-cache';
import { buildLocalCoverCacheUrl } from '/@/shared/utils/cover-cache-url';

const SAMPLE_PNG = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

describe('CoverArtCache (thin Rust forwarder)', () => {
    it('configures Rust backend once and serves cached bytes with immutable headers', async () => {
        const calls: Array<{ method: string; params?: unknown }> = [];
        const requestBackend = vi.fn(async (method: string, params?: unknown) => {
            calls.push({ method, params });
            if (method === 'coverArtGet') {
                return {
                    contentType: 'image/png',
                    dataBase64: SAMPLE_PNG.toString('base64'),
                    method: 'coverArtGet' as const,
                    status: 200,
                };
            }
            return { method } as any;
        });

        const cache = new CoverArtCache({
            cacheDir: '/tmp/cover-cache',
            ignoreSsl: true,
            requestBackend: requestBackend as any,
        });
        const targetUrl = 'https://music.example/rest/getCoverArt.view?id=al-1&size=160';
        const protocolUrl = buildLocalCoverCacheUrl(targetUrl, 'subsonic:srv:al-1:160');

        const res = await cache.handleProtocolRequest(new Request(protocolUrl));
        expect(res.status).toBe(200);
        expect(res.headers.get('Content-Type')).toBe('image/png');
        expect(res.headers.get('Cache-Control')).toContain('immutable');
        expect(Buffer.from(await res.arrayBuffer())).toEqual(SAMPLE_PNG);
        expect(calls[0]).toEqual({
            method: 'coverArtConfigure',
            params: { cacheDir: '/tmp/cover-cache', ignoreSsl: true },
        });
        expect(calls[1]?.method).toBe('coverArtGet');

        cache.clearMemory();
        await cache.clear();
        expect(calls.some((c) => c.method === 'coverArtClearMemory')).toBe(true);
        expect(calls.some((c) => c.method === 'coverArtClear')).toBe(true);
    });

    it('rejects invalid cover URLs with 400 and forwards upstream errors', async () => {
        const requestBackend = vi.fn(async (method: string) => {
            if (method === 'coverArtGet') {
                return {
                    error: 'Upstream response is not an image',
                    method: 'coverArtGet' as const,
                    status: 502,
                };
            }
            return { method } as any;
        });

        const cache = new CoverArtCache({
            cacheDir: '/tmp/cover-cache',
            requestBackend: requestBackend as any,
        });

        const invalidRes = await cache.handleProtocolRequest(
            new Request(
                'hibiki-cover://cache/?k=bad&u=https%3A%2F%2Fmusic.example%2Frest%2Fstream.view',
            ),
        );
        expect(invalidRes.status).toBe(400);

        const targetUrl = 'https://music.example/rest/getCoverArt.view?id=json';
        const errRes = await cache.handleProtocolRequest(
            new Request(buildLocalCoverCacheUrl(targetUrl, 'non-img')),
        );
        expect(errRes.status).toBe(502);
    });
});
