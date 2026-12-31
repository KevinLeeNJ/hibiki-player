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
    del: vi.fn(),
    get: async (key: string) => {
        if (key === 'player-store-queue') return db.queue;
        if (key === 'player-store') {
            return JSON.stringify({ state: { player: { index: 1, volume: 48 } }, version: 4 });
        }
        return undefined;
    },
    set: db.write,
}));

import { usePlayerStoreBase } from '/@/renderer/store/player.store';
import { flushPlayerQueuePersistence } from '/@/renderer/store/utils';

it('restores the saved queue after an early player action while IndexedDB is still reading', async () => {
    const store = usePlayerStoreBase;
    expect(store.getState().hydrated).toBe(false);
    store.getState().setVolume(30);
    await flushPlayerQueuePersistence();
    expect(db.write.mock.calls.some(([key]) => key === 'player-store')).toBe(false);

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
    await flushPlayerQueuePersistence();
    expect(db.write).toHaveBeenCalledWith('player-store-queue', JSON.stringify(queue));
});
