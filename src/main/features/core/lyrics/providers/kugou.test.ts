import { afterEach, describe, expect, it, vi } from 'vitest';

import { encodeKrc, samples, toKrc } from './lyric-fixtures';

import { kugouProvider } from '/@/main/features/core/lyrics/providers/kugou';

vi.mock('/@/main/logger', () => ({
    default: {
        debug: vi.fn(),
        error: vi.fn(),
    },
}));

const FETCH_OPTIONS = {
    fetchRomanization: false,
    fetchTranslation: false,
    ignoreTitleTranslation: false,
    sources: [],
};

describe('kugouProvider', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('falls back to plain LRC when Kugou download lacks a krc1 header', async () => {
        const plainLrc = '[00:01.00]さよならテンダー\n[00:04.50]次の行';
        const lrcBase64 = Buffer.from(plainLrc, 'utf8').toString('base64');

        const fetchMock = vi.fn(async (input: string | URL) => {
            const url = input instanceof URL ? input : new URL(input);
            if (url.pathname === '/v1/search') {
                return new Response(
                    JSON.stringify({
                        candidates: [{ accesskey: 'k1', id: '123' }],
                    }),
                    { status: 200 },
                );
            }
            if (url.pathname === '/download') {
                return new Response(JSON.stringify({ content: lrcBase64 }), { status: 200 });
            }
            throw new Error(`Unexpected URL: ${url.toString()}`);
        });
        vi.stubGlobal('fetch', fetchMock);

        const result = await kugouProvider.fetch('hash-sayonara', FETCH_OPTIONS);

        expect(result).not.toBeNull();
        expect(result?.lyrics.sourceFormat).toBe('lrc');
        expect(result?.lyrics.timingGranularity).toBe('line');
        expect(result?.lyrics.lyrics).toEqual([
            { startMs: 1000, text: 'さよならテンダー' },
            { startMs: 4500, text: '次の行' },
        ]);
    });

    it('retries with fmt=lrc when fmt=krc returns an unusable payload', async () => {
        const plainLrc = '[00:02.00]Sayonara Tender';
        const lrcBase64 = Buffer.from(plainLrc, 'utf8').toString('base64');
        const downloadFormats: string[] = [];

        const fetchMock = vi.fn(async (input: string | URL) => {
            const url = input instanceof URL ? input : new URL(input);
            if (url.pathname === '/v1/search') {
                return new Response(
                    JSON.stringify({
                        candidates: [{ accesskey: 'k2', id: '456' }],
                    }),
                    { status: 200 },
                );
            }
            if (url.pathname === '/download') {
                const fmt = url.searchParams.get('fmt') ?? '';
                downloadFormats.push(fmt);
                if (fmt === 'krc') {
                    return new Response(
                        JSON.stringify({
                            content: Buffer.from('not-krc-and-not-lrc').toString('base64'),
                        }),
                        { status: 200 },
                    );
                }
                return new Response(JSON.stringify({ content: lrcBase64 }), { status: 200 });
            }
            throw new Error(`Unexpected URL: ${url.toString()}`);
        });
        vi.stubGlobal('fetch', fetchMock);

        const result = await kugouProvider.fetch('hash-fallback', FETCH_OPTIONS);

        expect(downloadFormats).toEqual(['krc', 'lrc']);
        expect(result?.lyrics.sourceFormat).toBe('lrc');
        expect(result?.lyrics.lyrics).toEqual([{ startMs: 2000, text: 'Sayonara Tender' }]);
    });

    it('preserves word-level KRC decoding when krc1 header is present', async () => {
        const krcPayload = encodeKrc(toKrc(samples.jp));

        const fetchMock = vi.fn(async (input: string | URL) => {
            const url = input instanceof URL ? input : new URL(input);
            if (url.pathname === '/v1/search') {
                return new Response(
                    JSON.stringify({
                        candidates: [{ accesskey: 'k3', id: '789', krctype: 1 }],
                    }),
                    { status: 200 },
                );
            }
            return new Response(JSON.stringify({ content: krcPayload }), { status: 200 });
        });
        vi.stubGlobal('fetch', fetchMock);

        const result = await kugouProvider.fetch('hash-krc', FETCH_OPTIONS);

        expect(result?.lyrics.sourceFormat).toBe('krc');
        expect(result?.lyrics.timingGranularity).toBe('word');
        expect(result?.lyrics.lyrics).toHaveLength(2);
    });
});
