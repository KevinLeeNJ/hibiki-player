// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

vi.mock('idb-keyval', () => ({
    del: vi.fn(async () => undefined),
    get: vi.fn(async () => undefined),
    set: vi.fn(async () => undefined),
}));

import { usePlayerStore } from '/@/renderer/store/player.store';
import { Song } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

const makeSong = (id: string) =>
    ({
        id,
        name: `Song ${id}`,
    }) as Song;

describe('player store Play.SHUFFLE target pin', () => {
    it('places the held song first and shuffles all remaining songs into the queue', () => {
        const songs = [makeSong('s-1'), makeSong('s-2'), makeSong('s-3'), makeSong('s-4')];

        usePlayerStore.getState().addToQueueByType(songs, Play.SHUFFLE, 's-2');

        const state = usePlayerStore.getState();
        const queueSongs = state.queue.default.map((uniqueId) => state.queue.songs[uniqueId]?.id);

        expect(queueSongs[0]).toBe('s-2');
        expect(new Set(queueSongs)).toEqual(new Set(['s-1', 's-2', 's-3', 's-4']));
        expect(queueSongs).toHaveLength(4);
        expect(state.player.index).toBe(0);
        expect(state.queue.shuffled[0]).toBe(0);
        expect(state.queue.shuffled).toHaveLength(4);
    });
});
