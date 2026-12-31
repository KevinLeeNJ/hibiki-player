// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('idb-keyval', () => ({
    del: vi.fn(async () => undefined),
    get: vi.fn(async () => undefined),
    set: vi.fn(async () => undefined),
}));

import { usePlayerStore } from '/@/renderer/store/player.store';
import { Song } from '/@/shared/types/domain-types';
import { Play, PlayerRepeat, PlayerShuffle, PlayerStatus } from '/@/shared/types/types';

const makeSong = (id: string, albumId = 'album-1') =>
    ({
        albumId,
        id,
        name: `Song ${id}`,
    }) as Song;

describe('player store empty queue guards (P0-6)', () => {
    beforeEach(() => {
        usePlayerStore.getState().clearQueue();
        usePlayerStore.getState().setRepeat(PlayerRepeat.NONE);
        usePlayerStore.getState().setShuffle(PlayerShuffle.NONE);
    });

    it.each([PlayerRepeat.NONE, PlayerRepeat.ONE, PlayerRepeat.ALL])(
        'keeps index at 0 and status STOPPED on empty queue for repeat=%s',
        (repeat) => {
            const store = usePlayerStore.getState();
            store.setRepeat(repeat);

            store.mediaNext(false);
            expect(usePlayerStore.getState().player.index).toBe(0);
            expect(usePlayerStore.getState().player.status).toBe(PlayerStatus.STOPPED);

            expect(() => store.mediaNext(true)).not.toThrow();
            expect(usePlayerStore.getState().player.index).toBe(0);
            expect(usePlayerStore.getState().player.status).toBe(PlayerStatus.STOPPED);

            store.mediaPrevious(false);
            expect(usePlayerStore.getState().player.index).toBe(0);
            expect(usePlayerStore.getState().player.status).toBe(PlayerStatus.STOPPED);

            expect(() => store.mediaPrevious(true)).not.toThrow();
            expect(usePlayerStore.getState().player.index).toBe(0);
            expect(usePlayerStore.getState().player.status).toBe(PlayerStatus.STOPPED);

            const data = store.mediaAutoNext();
            expect(data.currentSong).toBeUndefined();
            expect(usePlayerStore.getState().player.index).toBe(0);
            expect(usePlayerStore.getState().player.status).toBe(PlayerStatus.STOPPED);
        },
    );
});

describe('player store clearSelected and recalculatePlayerIndex (P1-19)', () => {
    beforeEach(() => {
        usePlayerStore.getState().clearQueue();
        usePlayerStore.getState().setRepeat(PlayerRepeat.NONE);
        usePlayerStore.getState().setShuffle(PlayerShuffle.NONE);
    });

    it('keeps duplicate entries in insertion order while playing a shuffled queue', () => {
        const store = usePlayerStore.getState();
        store.addToQueueByType([makeSong('a'), makeSong('b'), makeSong('a')], Play.NOW);
        store.setShuffle(PlayerShuffle.TRACK);
        const entries = store.getQueue();
        expect(entries.map((entry) => entry.id)).toEqual(['a', 'b', 'a']);
        expect(entries.map((entry) => entry._uniqueId)).toEqual(
            usePlayerStore.getState().queue.default,
        );
        expect(entries[0]._uniqueId).not.toBe(entries[2]._uniqueId);
    });

    it('resets index to 0 and status to STOPPED when clearSelected empties the queue', () => {
        const songs = [makeSong('s-1'), makeSong('s-2')];
        usePlayerStore.getState().addToQueueByType(songs, Play.NOW);
        const queued = usePlayerStore.getState().getQueue();

        usePlayerStore.getState().clearSelected(queued);

        const state = usePlayerStore.getState();
        expect(state.queue.default).toHaveLength(0);
        expect(state.player.index).toBe(0);
        expect(state.player.status).toBe(PlayerStatus.STOPPED);
    });

    it('clamps player.index when clearSelected removes the active last track', () => {
        const songs = [makeSong('s-1'), makeSong('s-2'), makeSong('s-3')];
        usePlayerStore.getState().addToQueueByType(songs, Play.NOW, 's-3');
        const active = usePlayerStore.getState().getCurrentSong()!;
        expect(usePlayerStore.getState().player.index).toBe(2);

        usePlayerStore.getState().clearSelected([active]);

        const state = usePlayerStore.getState();
        expect(state.queue.default).toHaveLength(2);
        expect(state.player.index).toBe(1);
        expect(state.getCurrentSong()?.id).toBe('s-2');
    });

    it('maps player.index through queue.shuffled when clearSelected runs under shuffle', () => {
        const songs = ['s-1', 's-2', 's-3', 's-4', 's-5'].map((id) => makeSong(id));
        usePlayerStore.getState().addToQueueByType(songs, Play.NOW, 's-1');
        usePlayerStore.getState().setShuffle(PlayerShuffle.TRACK);

        // Pin a deterministic shuffled order where default index 3 ('s-4') is at shuffled index 1.
        usePlayerStore.setState((state) => {
            state.queue.shuffled = [2, 3, 0, 4, 1];
            state.player.index = 1;
        });

        const activeBefore = usePlayerStore.getState().getCurrentSong()!;
        expect(activeBefore.id).toBe('s-4');

        // Remove default index 0 ('s-1'), which shifts 's-4' from default index 3 to 2
        // and keeps it at shuffled index 1 (since index 0 was after shuffled index 1).
        const toRemove = usePlayerStore.getState().getQueue()[0];
        usePlayerStore.getState().clearSelected([toRemove]);

        const state = usePlayerStore.getState();
        expect(state.getCurrentSong()?._uniqueId).toBe(activeBefore._uniqueId);
        expect(state.queue.shuffled[state.player.index]).toBe(
            state.queue.default.indexOf(activeBefore._uniqueId),
        );
    });
});

describe('player store shuffle index sync (P1-20)', () => {
    beforeEach(() => {
        usePlayerStore.getState().clearQueue();
        usePlayerStore.getState().setRepeat(PlayerRepeat.NONE);
        usePlayerStore.getState().setShuffle(PlayerShuffle.NONE);
    });

    it('keeps the active song pointer synced across shuffle, shuffleAll, and shuffleSelected', () => {
        const songs = Array.from({ length: 12 }, (_, i) => makeSong(`t-${i + 1}`));
        usePlayerStore.getState().addToQueueByType(songs, Play.NOW, 't-6');
        usePlayerStore.getState().setShuffle(PlayerShuffle.TRACK);

        const active = usePlayerStore.getState().getCurrentSong()!;
        expect(active.id).toBe('t-6');

        for (let i = 0; i < 5; i++) {
            usePlayerStore.getState().shuffle();
            expect(usePlayerStore.getState().getCurrentSong()?._uniqueId).toBe(active._uniqueId);
        }

        for (let i = 0; i < 5; i++) {
            usePlayerStore.getState().shuffleAll();
            expect(usePlayerStore.getState().getCurrentSong()?._uniqueId).toBe(active._uniqueId);
        }

        const selected = usePlayerStore.getState().getQueue().slice(0, 8);
        for (let i = 0; i < 5; i++) {
            usePlayerStore.getState().shuffleSelected(selected);
            expect(usePlayerStore.getState().getCurrentSong()?._uniqueId).toBe(active._uniqueId);
        }
    });
});
