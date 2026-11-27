import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
    clearAllCache,
    readCache,
    recordCascadeFailure,
    writeCache,
    writeNegativeCache,
} from './cache';

import log from '/@/main/logger';
import {
    LyricsFetchOptions,
    LyricSource,
    LyricsScope,
    ProviderLyricsResult,
} from '/@/shared/types/domain-types';

const store = vi.hoisted(() => ({
    clearLyricsCache: vi.fn(),
    getLyricsCache: vi.fn(),
    putLyricsCache: vi.fn(),
    recordCascadeFailure: vi.fn(),
}));
vi.mock('/@/main/features/core/storage', () => ({ localStore: store }));
vi.mock('/@/main/logger', () => ({ default: { warn: vi.fn() } }));

const scope: LyricsScope = {
    accountId: 'acct',
    mediaVersion: 'flac:1:2',
    serverId: 'srv',
    songId: 'song-1',
};

const result: ProviderLyricsResult = {
    lyrics: {
        artist: 'Jay Chou',
        lyrics: [{ startMs: 0, text: 'line' }],
        name: '夜曲',
        remote: true,
        remoteId: 'rid-1',
        source: LyricSource.NETEASE,
        timingGranularity: 'line',
    },
    romanization: null,
    translation: null,
};

const options: LyricsFetchOptions = {
    fetchRomanization: true,
    fetchTranslation: false,
    ignoreTitleTranslation: true,
    sources: [LyricSource.NETEASE],
};

beforeEach(() => {
    vi.resetAllMocks();
    store.putLyricsCache.mockImplementation(async (_scope, entry) => {
        // The backend returns what JSON keeps.
        store.getLyricsCache.mockResolvedValue(JSON.parse(JSON.stringify(entry)));
    });
});

describe('lyrics cache', () => {
    it('round-trips the result, candidates and overlay flags', async () => {
        await writeCache(scope, result, [], options);

        expect(store.putLyricsCache).toHaveBeenCalledWith(scope, expect.anything());
        expect(await readCache(scope)).toMatchObject({
            cascadeFailures: 0,
            fallbacks: [],
            overlays: { romanization: true, translation: false },
            result,
        });
    });

    it('gives negative entries a much shorter ttl than positive ones', async () => {
        await writeCache(scope, result);
        await writeNegativeCache(scope);
        const [positive, negative] = store.putLyricsCache.mock.calls.map(([, entry]) => entry);

        expect((await readCache(scope))?.result).toBeNull();
        expect(negative.expiresAt - negative.fetchedAt).toBeLessThan(
            positive.expiresAt - positive.fetchedAt,
        );
    });

    it.each([{ contentHash: 'x', result }, { parserVersion: 0, result }, 'broken', null])(
        'treats a payload from another parser as a miss: %j',
        async (payload) => {
            const record = { cascadeFailures: 0, expiresAt: 2, fetchedAt: 1, payload };
            store.getLyricsCache.mockResolvedValue(record);

            expect(await readCache(scope)).toBeNull();
        },
    );

    it('degrades to a logged cache miss when the store is unavailable', async () => {
        const error = new Error('Backend STORE_ERROR');
        for (const method of Object.values(store)) method.mockRejectedValue(error);

        expect(await readCache(scope)).toBeNull();
        await writeCache(scope, result);
        await writeNegativeCache(scope);
        await recordCascadeFailure(scope);

        expect(log.warn).toHaveBeenCalledTimes(4);
        expect(log.warn).toHaveBeenCalledWith('Lyrics cache unavailable', {
            action: 'read',
            error,
        });
    });

    it('reports a failed manual clear to the caller', async () => {
        store.clearLyricsCache.mockRejectedValue(new Error('locked'));
        await expect(clearAllCache()).rejects.toThrow('locked');
    });
});
