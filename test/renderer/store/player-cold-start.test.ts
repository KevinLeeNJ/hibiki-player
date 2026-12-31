// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
    let resolveQueue!: (data: string) => void;
    const queue = new Promise<string>((resolve) => {
        resolveQueue = resolve;
    });
    return { queue, resolveQueue, write: vi.fn() };
});

vi.mock('idb-keyval', () => ({
    delMany: vi.fn(),
    getMany: async () => [
        JSON.stringify({ state: { player: { index: 1, volume: 48 } }, version: 4 }),
        await db.queue,
        39,
    ],
    setMany: db.write,
}));

import { flushPlayback, playerStoreStorage } from '/@/renderer/store/player-persistence';
import { usePlayerStoreBase } from '/@/renderer/store/player.store';
import { useTimestampStoreBase } from '/@/renderer/store/timestamp.store';

it('restores the saved queue after an early player action while IndexedDB is still reading', async () => {
    const store = usePlayerStoreBase;
    expect(store.getState().hydrated).toBe(false);
    store.getState().setVolume(30);
    await flushPlayback();
    expect(db.write).not.toHaveBeenCalled();

    const queue = {
        default: ['a', 'b'],
        priority: [],
        shuffled: [],
        songs: { a: { id: 'first' }, b: { id: 'second' } },
    };
    db.resolveQueue(JSON.stringify(queue));
    await vi.waitFor(() => expect(store.getState().hydrated).toBe(true));
    expect(store.getState().player).toMatchObject({ index: 1, volume: 48 });
    expect(store.getState().getCurrentSong()?.id).toBe('second');
    await flushPlayback();
    expect(useTimestampStoreBase.getState().timestamp).toBe(39);
    const snapshot = Object.fromEntries(db.write.mock.lastCall![0]);
    expect(JSON.parse(snapshot['player-store']).state.player.index).toBe(1);
    expect(snapshot['player-store-queue']).toBe(JSON.stringify(queue));
    expect(snapshot['player-timestamp']).toBe(39);
});

it('saves the latest queue even while playback controls keep updating the player', async () => {
    vi.useFakeTimers();
    db.write.mockClear();
    const queue = { default: ['a'], songs: { a: { id: 'first' } } };
    const latest = { default: ['b'], songs: { b: { id: 'latest' } } };
    const save = (value: typeof latest | typeof queue, paused: boolean) =>
        playerStoreStorage.setItem('player-store', { state: { player: { paused }, queue: value } });
    try {
        await save(queue, false);
        await save(latest, false);
        for (let i = 0; i < 8; i++) {
            await vi.advanceTimersByTimeAsync(325);
            await save(latest, i % 2 === 0);
        }
        const writes = db.write.mock.calls
            .flatMap(([entries]) => entries)
            .filter(([key]) => key === 'player-store-queue');
        expect(writes).toEqual([['player-store-queue', JSON.stringify(latest)]]);
    } finally {
        await flushPlayback();
        vi.useRealTimers();
    }
});
