// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ getMany: vi.fn(), setMany: vi.fn() }));
vi.mock('idb-keyval', () => ({ ...db, delMany: vi.fn() }));

import { flushPlayback, playerStoreStorage } from '/@/renderer/store/player-persistence';
import { setTimestamp, useTimestampStoreBase } from '/@/renderer/store/timestamp.store';

afterEach(async () => {
    await playerStoreStorage.removeItem('player-store');
    vi.useRealTimers();
    vi.clearAllMocks();
});

it('throttles progress without rewriting an unchanged queue', async () => {
    vi.useFakeTimers();
    const queue = { default: ['a'], songs: { a: { id: 'first' } } };
    playerStoreStorage.setItem('player-store', { state: { player: { index: 0 }, queue } });
    await flushPlayback();
    db.setMany.mockClear();
    setTimestamp(10);
    setTimestamp(11);
    setTimestamp(12);
    expect(db.setMany).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5000);
    setTimestamp(12);
    await flushPlayback();
    expect(db.setMany).toHaveBeenCalledTimes(1);
    const snapshot = Object.fromEntries(db.setMany.mock.calls[0][0]);
    expect(snapshot['player-timestamp']).toBe(12);
    expect(snapshot).not.toHaveProperty('player-store-queue');
});

it('reads legacy embedded queues without overriding a newer seek', async () => {
    const queue = { default: ['a'], songs: { a: { id: 'first' } } };
    db.getMany.mockResolvedValue([JSON.stringify({ state: { queue }, version: 3 }), undefined, 72]);
    const loading = playerStoreStorage.getItem('player-store');
    setTimestamp(16);
    expect(await loading).toMatchObject({ state: { queue } });
    expect(useTimestampStoreBase.getState().timestamp).toBe(16);
});

it('clears the saved queue and position together when resume is off', async () => {
    playerStoreStorage.setItem('player-store', { state: { player: {} } });
    await flushPlayback();
    const snapshot = Object.fromEntries(db.setMany.mock.calls[0][0]);
    expect(snapshot['player-store-queue']).toBeNull();
    expect(snapshot['player-timestamp']).toBe(0);
});
