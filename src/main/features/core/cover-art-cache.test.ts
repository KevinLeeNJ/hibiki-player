import { mkdtemp, readdir, rm } from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CoverArtCache } from './cover-art-cache';

import { buildLocalCoverCacheUrl } from '/@/shared/utils/cover-cache-url';

const SAMPLE_PNG = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

describe('CoverArtCache', () => {
    let tempDir: string;

    beforeEach(async () => {
        tempDir = await mkdtemp(path.join(os.tmpdir(), 'hibiki-cover-cache-test-'));
    });

    afterEach(async () => {
        await rm(tempDir, { force: true, maxRetries: 5, recursive: true, retryDelay: 25 });
    });

    it('serves from L1 memory and persists to L2 disk across instances', async () => {
        const directFetch = vi.fn(async () => ({
            buffer: SAMPLE_PNG,
            contentType: 'image/png',
        }));

        const targetUrl = 'https://music.example/rest/getCoverArt.view?id=al-1&size=160';
        const protocolUrl = buildLocalCoverCacheUrl(targetUrl, 'subsonic:srv:al-1:160');

        const cache1 = new CoverArtCache({ cacheDir: tempDir, directFetch });
        const res1 = await cache1.handleProtocolRequest(new Request(protocolUrl));
        expect(res1.status).toBe(200);
        expect(res1.headers.get('Content-Type')).toBe('image/png');
        expect(Buffer.from(await res1.arrayBuffer())).toEqual(SAMPLE_PNG);
        expect(directFetch).toHaveBeenCalledTimes(1);

        await vi.waitFor(async () => {
            const files = await readdir(tempDir);
            expect(files.some((f) => f.endsWith('.cache'))).toBe(true);
        });

        // L1 hit in same instance
        const res2 = await cache1.handleProtocolRequest(new Request(protocolUrl));
        expect(res2.status).toBe(200);
        expect(directFetch).toHaveBeenCalledTimes(1);
        cache1.destroy();

        // L2 disk hit in fresh instance (empty L1 memory)
        const cache2 = new CoverArtCache({ cacheDir: tempDir, directFetch });
        const res3 = await cache2.handleProtocolRequest(new Request(protocolUrl));
        expect(res3.status).toBe(200);
        expect(res3.headers.get('Content-Type')).toBe('image/png');
        expect(Buffer.from(await res3.arrayBuffer())).toEqual(SAMPLE_PNG);
        expect(directFetch).toHaveBeenCalledTimes(1);

        await cache2.clear();
        const filesAfterClear = await readdir(tempDir).catch(() => []);
        expect(filesAfterClear).toHaveLength(0);
        cache2.destroy();
    });

    it('deduplicates concurrent in-flight upstream fetches for the same cacheKey', async () => {
        let resolveFetch!: () => void;
        const directFetch = vi.fn(
            () =>
                new Promise<{ buffer: Buffer; contentType: string }>((resolve) => {
                    resolveFetch = () =>
                        resolve({
                            buffer: SAMPLE_PNG,
                            contentType: 'image/jpeg',
                        });
                }),
        );

        const targetUrl = 'https://music.example/rest/getCoverArt.view?id=al-2&size=360';
        const protocolUrl = buildLocalCoverCacheUrl(targetUrl, 'subsonic:srv:al-2:360');
        const cache = new CoverArtCache({ cacheDir: tempDir, directFetch });

        const pending = Promise.all([
            cache.handleProtocolRequest(new Request(protocolUrl)),
            cache.handleProtocolRequest(new Request(protocolUrl)),
            cache.handleProtocolRequest(new Request(protocolUrl)),
        ]);

        await vi.waitFor(() => expect(directFetch).toHaveBeenCalledTimes(1));
        resolveFetch();

        const [a, b, c] = await pending;
        expect(a.status).toBe(200);
        expect(b.status).toBe(200);
        expect(c.status).toBe(200);
        expect(directFetch).toHaveBeenCalledTimes(1);

        await vi.waitFor(async () => {
            const files = await readdir(tempDir);
            expect(files.some((f) => f.endsWith('.cache'))).toBe(true);
        });
        cache.destroy();
    });

    it('delegates to proxyFetch when session resolveProxy returns a proxy', async () => {
        const proxyFetch = vi.fn(
            async () =>
                new Response(SAMPLE_PNG, {
                    headers: { 'Content-Type': 'image/webp' },
                    status: 200,
                }),
        );
        const cache = new CoverArtCache({
            cacheDir: tempDir,
            proxyFetch,
            resolveProxy: async () => 'PROXY 127.0.0.1:7890',
        });

        const targetUrl = 'https://music.example/rest/getCoverArt.view?id=al-proxy';
        const protocolUrl = buildLocalCoverCacheUrl(targetUrl, 'subsonic:srv:al-proxy:160');

        const response = await cache.handleProtocolRequest(new Request(protocolUrl));
        expect(response.status).toBe(200);
        expect(response.headers.get('Content-Type')).toBe('image/webp');
        expect(proxyFetch).toHaveBeenCalledTimes(1);
        expect(proxyFetch).toHaveBeenCalledWith(targetUrl);

        await vi.waitFor(async () => {
            const files = await readdir(tempDir);
            expect(files.some((f) => f.endsWith('.cache'))).toBe(true);
        });
        cache.destroy();
    });

    it('rejects non-cover URLs and does not cache non-image responses', async () => {
        const proxyFetch = vi.fn(
            async () =>
                new Response('{"error":"not image"}', {
                    headers: { 'Content-Type': 'application/json' },
                    status: 200,
                }),
        );
        const cache = new CoverArtCache({
            cacheDir: tempDir,
            proxyFetch,
            resolveProxy: async () => 'PROXY 127.0.0.1:7890',
        });

        const invalidRes = await cache.handleProtocolRequest(
            new Request(
                'hibiki-cover://cache/?k=bad&u=https%3A%2F%2Fmusic.example%2Frest%2Fstream.view',
            ),
        );
        expect(invalidRes.status).toBe(400);

        const nonImageTarget = 'https://music.example/rest/getCoverArt.view?id=json';
        const nonImageRes = await cache.handleProtocolRequest(
            new Request(buildLocalCoverCacheUrl(nonImageTarget, 'non-img')),
        );
        expect(nonImageRes.status).toBe(502);

        const files = await readdir(tempDir).catch(() => []);
        expect(files).toHaveLength(0);
        cache.destroy();
    });

    it('drops in-memory LRU buffers on clearMemory() while keeping disk cache intact', async () => {
        const payload = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        const directFetch = vi.fn(async () => ({
            buffer: payload,
            contentType: 'image/png',
        }));
        const cache = new CoverArtCache({
            cacheDir: tempDir,
            directFetch,
            resolveProxy: async () => 'DIRECT',
        });

        const targetUrl = 'https://music.example/rest/getCoverArt.view?id=mem-pressure';
        await cache.getCover('mem-pressure-key', targetUrl);
        expect(directFetch).toHaveBeenCalledTimes(1);

        // Allow fire-and-forget disk write to settle before clearing memory.
        await new Promise((resolve) => setTimeout(resolve, 25));
        cache.clearMemory();

        const fromDisk = await cache.getCover('mem-pressure-key', targetUrl);
        expect(fromDisk.buffer.equals(payload)).toBe(true);
        expect(directFetch).toHaveBeenCalledTimes(1);
        cache.destroy();
    });
});
