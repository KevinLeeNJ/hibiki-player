import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { testBackend } from './audio-test-fixture';

import { LocalStore } from '/@/main/features/core/storage/local-store';
import { MAX_BACKEND_FRAME_BYTES } from '/@/shared/backend/constants';

const scope = { accountId: 'listener', mediaVersion: 'size:1', serverId: 'server', songId: '1' };
const payload = { lines: ['中文', '👩‍👩‍👧', 'é'], nested: { value: null } };
const entry = (length = 0) => ({
    cascadeFailures: 0,
    expiresAt: Date.now() + 60000,
    fetchedAt: Date.now(),
    payload: length ? 'x'.repeat(length) : payload,
});
let directory: string;

beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'feishin-store-'));
});
afterEach(() => rmSync(directory, { recursive: true }));

it('keeps lyrics and bindings across real sidecar restarts without opening audio', async () => {
    const path = join(directory, '本地 store.sqlite3');
    let client = await testBackend();
    const store = new LocalStore(
        async () => client,
        () => path,
    );
    const selection = { artist: 'A', id: '1', name: 'N', remote: true, source: 'NetEase' };
    try {
        await store.putLyricsCache(scope, entry());
        await store.recordCascadeFailure(scope);
        await store.setLyricsBinding(scope, { offsetMs: -40.5, selection });
        await client.stop();

        client = await testBackend();
        expect(await store.getLyricsCache(scope)).toMatchObject({ cascadeFailures: 1, payload });
        expect(await store.getLyricsCache({ ...scope, accountId: 'other' })).toBeNull();
        await store.clearLyricsCache();
        expect(await store.getLyricsCache(scope)).toBeNull();
        expect(await store.listLyricsBindings()).toEqual([
            { binding: { offsetMs: -40.5, selection }, scope },
        ]);
        expect(existsSync(path)).toBe(true);
    } finally {
        await client.stop();
    }
}, 20000);

it('reports storage errors while the backend keeps answering', async () => {
    const client = await testBackend();
    const store = new LocalStore(
        async () => client,
        () => join(directory, 'missing', 'store.sqlite3'),
    );
    try {
        await expect(client.request('lyricsCacheClear')).rejects.toThrow('STORE_CLOSED');
        await expect(store.getLyricsCache(scope)).rejects.toThrow('STORE_ERROR');
        await client.request('storeOpen', { path: join(directory, 'store.sqlite3') });
        await expect(
            client.request('lyricsCachePut', { entry: entry(600 * 1024), scope }),
        ).rejects.toThrow('INVALID_REQUEST');
        await expect(
            client.request('lyricsCachePut', { entry: entry(MAX_BACKEND_FRAME_BYTES), scope }),
        ).rejects.toThrow('Invalid backend frame length');
        expect((await client.request('health')).uptimeMs).toBeGreaterThanOrEqual(0);
    } finally {
        await client.stop();
    }
}, 20000);
