// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('idb-keyval', () => ({
    del: vi.fn(async () => undefined),
    get: vi.fn(async () => undefined),
    set: vi.fn(async () => undefined),
}));

import { eventEmitter } from '/@/renderer/events/event-emitter';
import {
    subscribeCurrentTrack,
    subscribePlayerQueue,
    subscribePlayerShuffle,
    updateQueueSong,
    usePlayerStore,
} from '/@/renderer/store/player.store';
import { useSettingsStore } from '/@/renderer/store/settings.store';
import {
    DEFAULT_SHUFFLE_ALL_SONG_LIMIT,
    useShuffleAllStore,
} from '/@/renderer/store/shuffle-all.store';
import { Song } from '/@/shared/types/domain-types';
import { Play, PlayerRepeat, PlayerShuffle, PlayerStatus } from '/@/shared/types/types';

const makeSong = (id: string) =>
    ({
        id,
        name: `Song ${id}`,
    }) as Song;

describe('player store Play.SHUFFLE target pin', () => {
    beforeEach(() => {
        usePlayerStore.getState().clearQueue();
        useShuffleAllStore.getState().actions.setStore({ limit: DEFAULT_SHUFFLE_ALL_SONG_LIMIT });
    });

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

    it('drops orphaned songs when replacing the queue via Play.NOW or Play.SHUFFLE', () => {
        const playlistA = [makeSong('a-1'), makeSong('a-2'), makeSong('a-3')];
        const playlistB = [makeSong('b-1'), makeSong('b-2')];

        usePlayerStore.getState().addToQueueByType(playlistA, Play.NOW);
        expect(Object.keys(usePlayerStore.getState().queue.songs)).toHaveLength(3);

        usePlayerStore.getState().addToQueueByType(playlistB, Play.SHUFFLE, 'b-2');
        const state = usePlayerStore.getState();
        expect(Object.keys(state.queue.songs)).toHaveLength(2);
        expect(state.queue.default).toHaveLength(2);
    });

    it('emits only the target song once on Play.NOW with playSongId without flashing song 0', () => {
        const songs = [makeSong('n-1'), makeSong('n-2'), makeSong('n-3')];
        const seenSongIds: (string | undefined)[] = [];
        const unsub = subscribeCurrentTrack(({ song }) => {
            seenSongIds.push(song?.id);
        });

        try {
            usePlayerStore.getState().addToQueueByType(songs, Play.NOW, 'n-3');
        } finally {
            unsub();
        }

        expect(seenSongIds).toEqual(['n-3']);
        expect(usePlayerStore.getState().getCurrentSong()?.id).toBe('n-3');
        expect(usePlayerStore.getState().getPlayerData().currentSong?.id).toBe('n-3');
        expect(usePlayerStore.getState().getPlayerData().previousSong?.id).toBe('n-2');
    });

    it('skips queue mutation in updateQueueSong when song is absent and patches when present', () => {
        const songs = [makeSong('u-1'), makeSong('u-2')];
        usePlayerStore.getState().addToQueueByType(songs, Play.NOW, 'u-1');

        const queueListener = vi.fn();
        const unsub = subscribePlayerQueue(queueListener);
        try {
            updateQueueSong('non-existent', { ...makeSong('non-existent'), name: 'Ignored' });
            expect(queueListener).not.toHaveBeenCalled();

            updateQueueSong('u-2', { ...makeSong('u-2'), name: 'Updated u-2' });
            expect(queueListener).toHaveBeenCalledTimes(1);
            expect(usePlayerStore.getState().getPlayerData().nextSong?.name).toBe('Updated u-2');
        } finally {
            unsub();
        }
    });

    it('caps Play.SHUFFLE queue length to the configured shuffle-all song limit while pinning the held song', () => {
        useShuffleAllStore.getState().actions.setStore({ limit: 5 });
        const songs = Array.from({ length: 20 }, (_, i) => makeSong(`cap-${i + 1}`));

        usePlayerStore.getState().addToQueueByType(songs, Play.SHUFFLE, 'cap-17');

        const state = usePlayerStore.getState();
        const queuedIds = state.queue.default.map((uid) => state.queue.songs[uid]?.id);

        expect(state.queue.default).toHaveLength(5);
        expect(state.queue.shuffled).toHaveLength(5);
        expect(Object.keys(state.queue.songs)).toHaveLength(5);
        expect(queuedIds[0]).toBe('cap-17');
        expect(state.player.index).toBe(0);
        expect(state.queue.shuffled[0]).toBe(0);
    });

    it('caps Play.LAST_SHUFFLE and Play.NEXT_SHUFFLE to the configured shuffle-all song limit without leaving orphan songs', () => {
        useShuffleAllStore.getState().actions.setStore({ limit: 3 });
        usePlayerStore.getState().addToQueueByType([makeSong('base-1')], Play.NOW);

        const batchA = Array.from({ length: 10 }, (_, i) => makeSong(`last-${i + 1}`));
        usePlayerStore.getState().addToQueueByType(batchA, Play.LAST_SHUFFLE);

        let state = usePlayerStore.getState();
        expect(state.queue.default).toHaveLength(4);
        expect(Object.keys(state.queue.songs)).toHaveLength(4);

        const batchB = Array.from({ length: 10 }, (_, i) => makeSong(`next-${i + 1}`));
        usePlayerStore.getState().addToQueueByType(batchB, Play.NEXT_SHUFFLE);

        state = usePlayerStore.getState();
        expect(state.queue.default).toHaveLength(7);
        expect(Object.keys(state.queue.songs)).toHaveLength(7);
    });

    it('does not truncate Play.NOW queues by the shuffle-all song limit', () => {
        useShuffleAllStore.getState().actions.setStore({ limit: 3 });
        const songs = Array.from({ length: 8 }, (_, i) => makeSong(`now-${i + 1}`));

        usePlayerStore.getState().addToQueueByType(songs, Play.NOW, 'now-2');

        const state = usePlayerStore.getState();
        expect(state.queue.default).toHaveLength(8);
        expect(Object.keys(state.queue.songs)).toHaveLength(8);
    });

    it('pins the held song at index 0 and caps to limit on large Play.SHUFFLE inputs', () => {
        useShuffleAllStore.getState().actions.setStore({ limit: 50 });
        const songs = Array.from({ length: 2000 }, (_, i) => makeSong(`big-${i + 1}`));

        usePlayerStore.getState().addToQueueByType(songs, Play.SHUFFLE, 'big-1337');

        const state = usePlayerStore.getState();
        const queuedIds = state.queue.default.map((uid) => state.queue.songs[uid]?.id);

        expect(state.queue.default).toHaveLength(50);
        expect(state.queue.shuffled).toHaveLength(50);
        expect(Object.keys(state.queue.songs)).toHaveLength(50);
        expect(new Set(queuedIds).size).toBe(50);
        expect(queuedIds[0]).toBe('big-1337');
        expect(state.player.index).toBe(0);
        expect(state.queue.shuffled[0]).toBe(0);
    });

    it('replaces upcoming shuffled tail without restarting or interrupting the active song', () => {
        useShuffleAllStore.getState().actions.setStore({ limit: 4 });
        const initial = [makeSong('s-1'), makeSong('s-2')];
        usePlayerStore.getState().addToQueueByType(initial, Play.SHUFFLE, 's-1');

        const active = usePlayerStore.getState().getCurrentSong()!;
        const seenSongIds: (string | undefined)[] = [];
        const unsub = subscribeCurrentTrack(({ song }) => {
            seenSongIds.push(song?.id);
        });

        try {
            const fullPool = [makeSong('s-1'), makeSong('s-3'), makeSong('s-4'), makeSong('s-5')];
            usePlayerStore.getState().replaceShuffledTail(active._uniqueId, fullPool);
        } finally {
            unsub();
        }

        const state = usePlayerStore.getState();
        expect(seenSongIds).toEqual([]);
        expect(state.getCurrentSong()?._uniqueId).toBe(active._uniqueId);
        expect(state.queue.default).toHaveLength(4);
        expect(state.queue.default[0]).toBe(active._uniqueId);
        expect(state.queue.shuffled).toHaveLength(4);
        expect(state.queue.shuffled[0]).toBe(0);
        const queuedIds = state.queue.default.map((uid) => state.queue.songs[uid]?.id);
        expect(new Set(queuedIds)).toEqual(new Set(['s-1', 's-3', 's-4', 's-5']));
    });

    it('ignores stale replaceShuffledTail calls when the active song has changed', () => {
        usePlayerStore.getState().addToQueueByType([makeSong('a-1'), makeSong('a-2')], Play.NOW);
        const staleUniqueId = usePlayerStore.getState().getCurrentSong()!._uniqueId;
        usePlayerStore.getState().addToQueueByType([makeSong('b-1')], Play.NOW);

        usePlayerStore
            .getState()
            .replaceShuffledTail(staleUniqueId, [makeSong('c-1'), makeSong('c-2')]);

        const state = usePlayerStore.getState();
        expect(state.queue.default).toHaveLength(1);
        expect(state.getCurrentSong()?.id).toBe('b-1');
    });
});

it.each([Play.NEXT, Play.NEXT_SHUFFLE, Play.LAST, Play.LAST_SHUFFLE])(
    'preserves shuffled playback order around a %s insertion with Up Next disabled',
    (mode) => {
        const previous = usePlayerStore.getState();
        const settings = useSettingsStore.getState();
        const changed = vi.fn();
        const { addToQueueByType, setShuffle } = previous;
        setShuffle(PlayerShuffle.NONE);
        const unsubscribe = subscribePlayerShuffle(changed);
        try {
            settings.actions.setSettings({ general: { upNextQueue: false } });
            setShuffle(PlayerShuffle.TRACK);
            addToQueueByType(['a', 'b', 'c'].map(makeSong), Play.NOW, 'b');
            const ids = () => {
                const { queue } = usePlayerStore.getState();
                return queue.shuffled.map((index) => queue.songs[queue.default[index]].id);
            };
            const order = ids();
            expect(order[0]).toBe('b');
            addToQueueByType(['x', 'y'].map(makeSong), mode);
            const updated = ids();
            const offset = mode === Play.NEXT || mode === Play.NEXT_SHUFFLE ? 1 : order.length;
            expect(updated.splice(offset, 2).sort()).toEqual(['x', 'y']);
            expect(updated).toEqual(order);
            expect(changed.mock.calls).toEqual([
                [{ shuffle: PlayerShuffle.TRACK }, { shuffle: PlayerShuffle.NONE }],
            ]);
        } finally {
            unsubscribe();
            usePlayerStore.setState(previous);
            settings.actions.setSettings({
                general: { upNextQueue: settings.general.upNextQueue },
            });
        }
    },
);

describe('player queue navigation', () => {
    beforeEach(() => {
        const state = usePlayerStore.getState();
        const settings = useSettingsStore.getState();
        settings.actions.setSettings({ general: { upNextQueue: true } });
        state.clearQueue();
        state.setShuffle(PlayerShuffle.NONE);
        state.addToQueueByType(['a', 'b', 'c', 'd'].map(makeSong), Play.NOW, 'b');
        return () => {
            usePlayerStore.setState(state);
            settings.actions.setSettings({
                general: { upNextQueue: settings.general.upNextQueue },
            });
        };
    });

    it('maps both play commands to shuffled positions and restores the song on disable', () => {
        const state = usePlayerStore.getState();
        const [a, b, c] = state.queue.default;
        const played = vi.fn();
        eventEmitter.on('PLAYER_PLAY', played);
        try {
            state.toggleShuffle();
            expect(state.getCurrentSong()?._uniqueId).toBe(b);
            expect(usePlayerStore.getState().player.index).toBe(0);
            const { shuffled } = usePlayerStore.getState().queue;
            state.mediaPlay(a);
            state.mediaPlayByIndex(2);
            expect(played.mock.calls).toEqual([
                [{ id: a, index: shuffled.indexOf(0) }],
                [{ id: c, index: shuffled.indexOf(2) }],
            ]);
            state.toggleShuffle();
            expect(usePlayerStore.getState().player.index).toBe(2);
            state.mediaPlayByIndex(-1);
            expect(usePlayerStore.getState().player.status).toBe(PlayerStatus.PAUSED);
        } finally {
            eventEmitter.off('PLAYER_PLAY', played);
        }
    });

    it('plays a dropped target by shuffled position and preserves all other songs', () => {
        const state = usePlayerStore.getState();
        state.toggleShuffle();
        state.addToQueueByUniqueId([makeSong('x')], state.queue.default[0], 'top', 'x');
        const { player, queue } = usePlayerStore.getState();
        expect(queue.shuffled[player.index]).toBe(0);
        expect(state.getCurrentSong()?.id).toBe('x');
        expect([...queue.shuffled].sort()).toEqual([0, 1, 2, 3, 4]);
        state.setShuffle(PlayerShuffle.NONE);
        expect(usePlayerStore.getState().player.index).toBe(0);
    });

    it('advances manually during repeat-one and stops at the end without repeat', () => {
        const state = usePlayerStore.getState();
        state.setRepeat(PlayerRepeat.ONE);
        state.mediaAutoNext();
        expect(state.getCurrentSong()?.id).toBe('b');
        state.mediaNext(true);
        expect(state.getCurrentSong()?.id).toBe('c');
        state.mediaNext(false);
        state.mediaNext(false);
        expect(state.getCurrentSong()?.id).toBe('d');
        state.setRepeat(PlayerRepeat.NONE);
        state.mediaNext(false);
        expect(usePlayerStore.getState().player.status).toBe(PlayerStatus.STOPPED);
        state.mediaNext(false);
        expect(usePlayerStore.getState().player.status).toBe(PlayerStatus.PLAYING);
        expect(state.getCurrentSong()?.id).toBe('b');
    });

    it('keeps a pinned row above Up Next while moving songs across the current row', () => {
        const state = usePlayerStore.getState();
        const [a, b, c, d] = state.getQueue().items;
        state.addToQueueByType([makeSong('x')], Play.NEXT);
        state.moveSelectedTo([d], b._uniqueId, 'bottom', true);
        state.moveSelectedToNext([a]);
        const order = () => state.getQueue().items.map((item) => item.id);
        expect(order()).toEqual(['b', 'd', 'a', 'x', 'c']);
        const { queue } = usePlayerStore.getState();
        expect(queue.priority.map((id) => queue.songs[id].id)).toEqual(['a', 'x']);
        state.moveSelectedToTop([c]);
        state.moveSelectedToBottom([a]);
        expect(order()).toEqual(['c', 'b', 'd', 'x', 'a']);
        expect(state.getCurrentSong()?.id).toBe('b');
    });
});
