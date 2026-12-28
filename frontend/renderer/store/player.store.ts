import merge from 'lodash/merge';
import { nanoid } from 'nanoid/non-secure';
import { useMemo } from 'react';
import { persist, subscribeWithSelector } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import { useShallow } from 'zustand/react/shallow';
import { createWithEqualityFn } from 'zustand/traditional';

import { eventEmitter } from '/@/renderer/events/event-emitter';
import { createSelectors } from '/@/renderer/lib/zustand';
import { useSettingsStore } from '/@/renderer/store/settings.store';
import { getShuffleAllSongLimit } from '/@/renderer/store/shuffle-all.store';
import {
    setTimestamp as setTimestampStore,
    useTimestampStoreBase,
} from '/@/renderer/store/timestamp.store';
import { migratePlayerStorePersist, playerStoreStorage } from '/@/renderer/store/utils';
import { sampleShuffled, shuffleInPlace } from '/@/renderer/utils/shuffle';
import { PlayerData, QueueData, QueueSong, Song } from '/@/shared/types/domain-types';
import {
    CrossfadeStyle,
    Play,
    PlayerRepeat,
    PlayerShuffle,
    PlayerStatus,
    PlayerStyle,
} from '/@/shared/types/types';

export interface PlayerState extends Actions, State {}

export type QueueGroupingProperty = keyof QueueSong;

interface Actions {
    addToQueueByType: (items: Song[], playType: Play, playSongId?: string) => void;
    addToQueueByUniqueId: (
        items: Song[],
        uniqueId: string,
        edge: 'bottom' | 'top',
        playSongId?: string,
        pinAboveUpNext?: boolean,
    ) => void;
    clearQueue: () => void;
    clearSelected: (items: QueueSong[]) => void;
    decreaseVolume: (value: number) => void;
    getCurrentSong: () => QueueSong | undefined;
    getPlayerData: () => PlayerData;
    getQueue: (groupBy?: QueueGroupingProperty) => GroupedQueue;
    getQueueOrder: () => GroupedQueue;
    increaseVolume: (value: number) => void;
    isFirstTrackInQueue: () => boolean;
    isLastTrackInQueue: () => boolean;
    mediaAutoNext: () => PlayerData;
    mediaNext: (toNextAlbum: boolean) => void;
    mediaPause: () => void;
    mediaPlay: (id?: string) => void;
    mediaPlayByIndex: (index: number) => void;
    mediaPrevious: (toPreviousAlbum: boolean) => void;
    mediaSeekToTimestamp: (timestamp: number) => void;
    mediaSkipBackward: (offset?: number) => void;
    mediaSkipForward: (offset?: number) => void;
    mediaStop: (options?: { reset?: boolean }) => void;
    mediaToggleMute: () => void;
    mediaTogglePlayPause: () => void;
    moveSelectedTo: (
        items: QueueSong[],
        uniqueId: string,
        edge: 'bottom' | 'top',
        pinAboveUpNext?: boolean,
    ) => void;
    moveSelectedToBottom: (items: QueueSong[]) => void;
    moveSelectedToNext: (items: QueueSong[]) => void;
    moveSelectedToTop: (items: QueueSong[]) => void;
    replaceShuffledTail: (expectedCurrentUniqueId: string, items: Song[]) => void;
    setCrossfadeDuration: (duration: number) => void;
    setCrossfadeStyle: (style: CrossfadeStyle) => void;
    setPauseOnNextSongEnd: (value: boolean) => void;
    setQueue: (data: Song[], index?: number, position?: number) => void;
    setRepeat: (repeat: PlayerRepeat) => void;
    setShuffle: (shuffle: PlayerShuffle) => void;
    setSpeed: (speed: number) => void;
    setTransitionType: (transitionType: PlayerStyle) => void;
    setVolume: (volume: number) => void;
    shuffle: () => void;
    shuffleAll: () => void;
    shuffleSelected: (items: QueueSong[]) => void;
    toggleRepeat: () => void;
    toggleShuffle: () => void;
}

interface GroupedQueue {
    groups: { count: number; name: string }[];
    items: QueueSong[];
}

interface State {
    hydrated: boolean;
    player: {
        crossfadeDuration: number;
        crossfadeStyle: CrossfadeStyle;
        index: number;
        muted: boolean;
        pauseOnNextSongEnd: boolean;
        playerNum: 1 | 2;
        repeat: PlayerRepeat;
        shuffle: PlayerShuffle;
        speed: number;
        status: PlayerStatus;
        transitionType: PlayerStyle;
        volume: number;
    };
    queue: QueueData;
}

type UpdatePlayer = (update: (state: PlayerState) => void) => void;

export function getDualPlayerSongs(
    playerNum: 1 | 2,
    currentSong: QueueSong | undefined,
    nextSong: QueueSong | undefined,
    repeat: PlayerRepeat,
): { player1: QueueSong | undefined; player2: QueueSong | undefined } {
    if (repeat === PlayerRepeat.ONE) {
        return {
            player1: playerNum === 1 ? currentSong : undefined,
            player2: playerNum === 2 ? currentSong : undefined,
        };
    }

    return {
        player1: playerNum === 1 ? currentSong : nextSong,
        player2: playerNum === 2 ? currentSong : nextSong,
    };
}

// Helper function to get song at actual queue index
export function getSongAtQueueIndex(
    queue: Pick<QueueData, 'default' | 'songs'>,
    queueIndex: number,
): QueueSong | undefined {
    if (queueIndex < 0 || queueIndex >= queue.default.length) {
        return undefined;
    }
    const id = queue.default[queueIndex];
    return id !== undefined ? queue.songs[id] : undefined;
}

// Helper function to check if shuffle is enabled
export function isShuffleEnabled(state: {
    player: { shuffle: PlayerShuffle };
    queue: { shuffled: number[] };
}): boolean {
    return state.player.shuffle === PlayerShuffle.TRACK && state.queue.shuffled.length > 0;
}

// Helper function to map shuffled position to actual queue position
export function mapShuffledToQueueIndex(shuffledIndex: number, shuffled: number[]): number {
    if (shuffledIndex >= 0 && shuffledIndex < shuffled.length) {
        return shuffled[shuffledIndex];
    }
    return shuffledIndex;
}

export function resolveQueueIndex(state: Pick<State, 'player' | 'queue'>): number {
    const index = state.player.index;
    return isShuffleEnabled(state) ? mapShuffledToQueueIndex(index, state.queue.shuffled) : index;
}

// Helper function to add new indexes to shuffled array after current position
function addIndexesToShuffled(
    shuffled: number[],
    currentShuffledIndex: number,
    newIndexes: number[],
): number[] {
    // Keep everything before and including current position
    const beforeCurrent = shuffled.slice(0, currentShuffledIndex + 1);
    // Shuffle everything after current position plus new indexes
    const afterCurrent = shuffled.slice(currentShuffledIndex + 1);
    const toShuffle = [...afterCurrent, ...newIndexes];
    return [...beforeCurrent, ...shuffleInPlace(toShuffle)];
}

// Helper function to adjust shuffled indexes when items are inserted
function adjustShuffledIndexesForInsertion(
    shuffled: number[],
    insertPosition: number,
    insertCount: number,
): number[] {
    return shuffled.map((idx) => {
        if (idx >= insertPosition) {
            return idx + insertCount;
        }
        return idx;
    });
}

function calculateNextIndex(state: State, manual = false) {
    const { index, repeat } = state.player;
    const last = playbackLength(state) - 1;
    if (last < 0) {
        return { nextIndex: 0, shouldStop: true };
    }
    if (repeat === PlayerRepeat.ONE) {
        // Only automatic advances repeat the current track.
        return { nextIndex: manual ? Math.min(last, index + 1) : index, shouldStop: false };
    }
    return {
        nextIndex: index === last ? 0 : index + 1,
        shouldStop: index === last && repeat !== PlayerRepeat.ALL,
    };
}

function emitPlayerStop(get: () => PlayerState, reset: boolean): void {
    const currentState = get();
    const currentIndex = currentState.player.index;
    const currentSong = getSongAtQueueIndex(currentState.queue, resolveQueueIndex(currentState));

    eventEmitter.emit('PLAYER_STOP', {
        id: currentSong?._uniqueId,
        index: currentIndex !== undefined && currentIndex >= 0 ? currentIndex : undefined,
        reset,
    });
}

// Helper function to generate shuffled indexes for a queue of given length
function generateShuffledIndexes(length: number): number[] {
    const indexes = Array.from({ length }, (_, i) => i);
    return shuffleInPlace(indexes);
}

function getNextSongInQueue(
    state: Pick<State, 'player' | 'queue'>,
    playbackIndex: number,
    queueIndex: number,
): QueueSong | undefined {
    const repeat = state.player.repeat;
    if (state.queue.default.length === 0) {
        return undefined;
    }
    if (isShuffleEnabled(state) && repeat !== PlayerRepeat.ONE) {
        const nextShuffledIndex = playbackIndex + 1;
        if (nextShuffledIndex < state.queue.shuffled.length) {
            return getSongAtQueueIndex(state.queue, state.queue.shuffled[nextShuffledIndex]);
        }
        if (repeat === PlayerRepeat.ALL && state.queue.shuffled.length > 0) {
            return getSongAtQueueIndex(state.queue, state.queue.shuffled[0]);
        }
        return undefined;
    }
    if (repeat === PlayerRepeat.ONE) {
        return getSongAtQueueIndex(state.queue, queueIndex);
    }
    if (repeat === PlayerRepeat.ALL) {
        const isLastTrack = queueIndex === state.queue.default.length - 1;
        return getSongAtQueueIndex(state.queue, isLastTrack ? 0 : queueIndex + 1);
    }
    return getSongAtQueueIndex(state.queue, queueIndex + 1);
}

function getPreviousSongInQueue(
    state: Pick<State, 'player' | 'queue'>,
    playbackIndex: number,
    queueIndex: number,
): QueueSong | undefined {
    const repeat = state.player.repeat;
    if (isShuffleEnabled(state)) {
        const prevShuffledIndex = playbackIndex - 1;
        if (prevShuffledIndex >= 0) {
            return getSongAtQueueIndex(state.queue, state.queue.shuffled[prevShuffledIndex]);
        }
        if (repeat === PlayerRepeat.ALL && state.queue.shuffled.length > 0) {
            return getSongAtQueueIndex(
                state.queue,
                state.queue.shuffled[state.queue.shuffled.length - 1],
            );
        }
        return undefined;
    }
    return queueIndex > 0 ? getSongAtQueueIndex(state.queue, queueIndex - 1) : undefined;
}

function insertQueueBatch(state: State, items: QueueSong[], type: Play) {
    const { player, queue } = state;
    const ids = items.map((item) => item._uniqueId);
    for (const item of items) queue.songs[item._uniqueId] = item;

    // When shuffle has no indexes yet, only LAST_SHUFFLE creates them.
    const trackShuffle = player.shuffle === PlayerShuffle.TRACK;
    const hasOrder = isShuffleEnabled(state);
    if (type === Play.LAST || type === Play.LAST_SHUFFLE) {
        const offset = queue.default.length;
        queue.default = [...queue.default, ...ids];
        if (type === Play.LAST_SHUFFLE ? trackShuffle : hasOrder) {
            queue.shuffled = [...queue.shuffled, ...shuffleInPlace(ids.map((_, i) => offset + i))];
        }
        return;
    }

    const useOrder = type === Play.NEXT ? trackShuffle : hasOrder;
    const position = (useOrder ? queue.shuffled[player.index] : player.index) + 1;
    queue.default = [...queue.default.slice(0, position), ...ids, ...queue.default.slice(position)];
    if (!hasOrder) return;
    const adjusted = adjustShuffledIndexesForInsertion(queue.shuffled, position, ids.length);
    const indexes = shuffleInPlace(ids.map((_, i) => position + i));
    queue.shuffled = [
        ...adjusted.slice(0, player.index + 1),
        ...indexes,
        ...adjusted.slice(player.index + 1),
    ];
}

function playbackLength(state: State) {
    return isShuffleEnabled(state) ? state.queue.shuffled.length : state.queue.default.length;
}

function playQueueIndex(set: UpdatePlayer, index: number, id?: string) {
    let playIndex = index;
    set((state) => {
        const position = isShuffleEnabled(state) ? state.queue.shuffled.indexOf(index) : -1;
        state.player.index = position === -1 ? index : position;
        syncUpNext(state);
        playIndex = state.player.index;
        setTimestampStore(0);
        state.player.status = PlayerStatus.PLAYING;
    });
    if (id) eventEmitter.emit('PLAYER_PLAY', { id, index: playIndex });
}

// Helper function to regenerate shuffled indexes if shuffle is enabled
function regenerateShuffledIndexesIfNeeded(
    state: {
        player: { index: number; shuffle: PlayerShuffle };
        queue: { default: string[]; shuffled: number[] };
    },
    currentUniqueId?: string,
): void {
    if (isShuffleEnabled(state)) {
        state.queue.shuffled = generateShuffledIndexes(state.queue.default.length);
        if (currentUniqueId) {
            const defaultIdx = state.queue.default.indexOf(currentUniqueId);
            const shuffledIdx = defaultIdx !== -1 ? state.queue.shuffled.indexOf(defaultIdx) : -1;
            if (shuffledIdx !== -1) {
                state.player.index = shuffledIdx;
            }
        }
    }
}

function replaceQueue(
    prev: State,
    items: QueueSong[],
    target: string | undefined,
    shuffle: boolean,
    set: (draft: Pick<State, 'player' | 'queue'>) => void,
) {
    const songs: Record<string, QueueSong> = {};
    for (const id of prev.queue.priority) {
        const existing = prev.queue.songs[id];
        if (existing) songs[id] = existing;
    }
    for (const item of items) songs[item._uniqueId] = item;
    const ids = items.map((item) => item._uniqueId);
    const nextDefault = [...ids, ...prev.queue.priority];
    const randomized = shuffle || prev.player.shuffle === PlayerShuffle.TRACK;
    const targetIndex = target ? (randomized ? ids : nextDefault).indexOf(target) : -1;
    const draft = {
        player: {
            ...prev.player,
            index: randomized ? 0 : Math.max(0, targetIndex),
            playerNum: 1 as const,
            status: PlayerStatus.PLAYING,
        },
        queue: {
            default: nextDefault,
            priority: [...prev.queue.priority],
            shuffled: randomized
                ? shuffledWithTarget(ids.length, targetIndex)
                : prev.queue.shuffled,
            songs,
        },
    };
    syncUpNext(draft);
    setTimestampStore(0);
    set(draft);
    const id = target ?? getSongAtQueueIndex(draft.queue, resolveQueueIndex(draft))?._uniqueId;
    if (id !== undefined) eventEmitter.emit('PLAYER_PLAY', { id, index: draft.player.index });
}

function resolvePlayerData(state: Pick<State, 'player' | 'queue'>): PlayerData {
    const index = state.player.index;
    const queueIndex = resolveQueueIndex(state);
    const currentSong = getSongAtQueueIndex(state.queue, queueIndex);
    const previousSong = getPreviousSongInQueue(state, index, queueIndex);
    const nextSong = getNextSongInQueue(state, index, queueIndex);
    const { player1, player2 } = getDualPlayerSongs(
        state.player.playerNum,
        currentSong,
        nextSong,
        state.player.repeat,
    );

    return {
        currentSong,
        index: queueIndex,
        nextSong,
        num: state.player.playerNum,
        player1,
        player2,
        previousSong,
        queueLength: state.queue.default.length,
        status: state.player.status,
    };
}

function selectShuffledQueueSongs(
    items: Song[],
    limit: number,
    playSongId?: string,
): { hasTarget: boolean; songs: QueueSong[] } {
    if (limit <= 0 || items.length === 0) {
        return { hasTarget: false, songs: [] };
    }

    if (playSongId) {
        const targetIndex = items.findIndex((item) => item.id === playSongId);
        if (targetIndex !== -1) {
            const target = items[targetIndex];
            const remaining = items.filter((_, i) => i !== targetIndex);
            const sampled = sampleShuffled(remaining, Math.max(0, limit - 1));
            return {
                hasTarget: true,
                songs: [target, ...sampled].map(toQueueSong),
            };
        }
    }

    return {
        hasTarget: false,
        songs: sampleShuffled(items, limit).map(toQueueSong),
    };
}

function shuffledWithTarget(length: number, target: number) {
    if (target < 0) return generateShuffledIndexes(length);
    const remaining = Array.from({ length: length - 1 }, (_, i) => (i < target ? i : i + 1));
    return [target, ...shuffleInPlace(remaining)];
}

function skipTo(set: UpdatePlayer, index: number) {
    set((state) => {
        state.player.index = index;
        state.player.playerNum = 1;
        setTimestampStore(0);
        // Chromium drops OS media keys if a new source loads while stopped.
        if (state.player.status === PlayerStatus.STOPPED)
            state.player.status = PlayerStatus.PLAYING;
        syncUpNext(state);
    });
}

const isUpNextQueueEnabled = () => useSettingsStore.getState().general.upNextQueue;

const sameIds = <T>(a: T[], b: T[]) => a.length === b.length && a.every((v, i) => v === b[i]);

// After songs are dragged or moved in the queue: Up Next songs moved out of the section become
// normal queue items, and moved songs dropped inside it (directly after the current song, after
// a Queue item pinned above the section, or after another Up Next song) join it.
function regroupUpNext(
    state: Pick<State, 'player' | 'queue'>,
    currentId: string | undefined,
    movedIds: string[],
    pinAboveUpNext = false,
): void {
    if (state.queue.priority.length === 0) return;

    const moved = new Set(movedIds);
    const kept = new Set(state.queue.priority.filter((id) => !moved.has(id)));

    // Queue items can be pinned between the current song and the Up Next block (dropped on the
    // bottom of the first Queue section). While sitting there they keep the Up Next run going,
    // so a song dropped just above the section still joins it.
    const lastKeptIndex = [...kept].reduce((last, id) => {
        const index = state.queue.default.indexOf(id);
        return index > last ? index : last;
    }, -1);

    const upNext: string[] = [];
    let previousIsUpNext = false;

    state.queue.default.forEach((id, index) => {
        if (id === currentId) {
            previousIsUpNext = true;
            return;
        }

        if (kept.has(id)) {
            previousIsUpNext = true;
            upNext.push(id);
            return;
        }

        if (moved.has(id)) {
            if (previousIsUpNext) upNext.push(id);
            return;
        }

        previousIsUpNext = previousIsUpNext && index < lastKeptIndex;
    });

    state.queue.priority = upNext;
    syncUpNext(state);
    if (pinAboveUpNext) {
        state.queue.priority = state.queue.priority.filter((id) => !moved.has(id));
    }
}

// True when a drop on the bottom edge of the row with `targetUniqueId` lands in the first
// Queue section, above the Up Next block (rows at or below the current song). Dropping there
// should keep the items in the Queue section instead of joining Up Next.
export const isUpNextQueueBoundaryDrop = (
    targetUniqueId: string,
    edge: 'bottom' | 'top',
): boolean => {
    if (edge !== 'bottom') return false;

    const state = usePlayerStoreBase.getState();
    const upNext = state.queue.priority;
    if (upNext.length === 0) return false;

    const upNextStart = state.queue.default.indexOf(upNext[0]);
    const rowIndex = state.queue.default.indexOf(targetUniqueId);

    if (!state.getCurrentSong()?._uniqueId) return false;

    const currentIndex =
        state.getCurrentSong() !== undefined
            ? state.queue.default.indexOf(state.getCurrentSong()!._uniqueId)
            : -1;

    return rowIndex >= currentIndex && rowIndex < upNextStart;
};

// Keeps the Up Next songs (queue.priority) as a contiguous block after the current song, in
// both the displayed order and the shuffled play order. Queue items pinned between the current
// song and the block are left in place. Songs that are playing or were removed from the queue
// leave Up Next.
function syncUpNext(state: Pick<State, 'player' | 'queue'>): void {
    const { player, queue } = state;
    if (queue.priority.length === 0) return;

    if (!isUpNextQueueEnabled()) {
        queue.priority = [];
        return;
    }

    const shuffle = isShuffleEnabled(state);
    const playOrder = shuffle ? queue.shuffled.map((i) => queue.default[i]) : queue.default;
    const currentId: string | undefined = playOrder[player.index];
    const inQueue = new Set(queue.default);
    const upNext = queue.priority.filter((id) => id !== currentId && inQueue.has(id));
    const upNextSet = new Set(upNext);

    const placeAfterCurrent = (ids: string[]) => {
        const rest = ids.filter((id) => !upNextSet.has(id));
        const at = currentId === undefined ? 0 : rest.indexOf(currentId) + 1;
        return [...rest.slice(0, at), ...upNext, ...rest.slice(at)];
    };

    // The block stays put only while it sits in front of the current song (queue items pinned
    // between them are allowed). Playing a song at or below the block settles it: the played song
    // and every queue song above it move in front of Up Next, so Up Next keeps playing next.
    const blockIsInFrontOfCurrent = (ids: string[]) => {
        if (upNext.length === 0) return false;

        const start = ids.indexOf(upNext[0]);
        if (start === -1 || !upNext.every((id, offset) => ids[start + offset] === id)) return false;

        const currentIndex = currentId === undefined ? -1 : ids.indexOf(currentId);
        return start > currentIndex;
    };
    const settle = (ids: string[]) => (blockIsInFrontOfCurrent(ids) ? ids : placeAfterCurrent(ids));

    if (!sameIds(upNext, queue.priority)) queue.priority = upNext;

    const newDefault = settle(queue.default);
    if (!sameIds(newDefault, queue.default)) queue.default = newDefault;

    if (shuffle) {
        const newPlayOrder = settle(playOrder);
        const position = new Map(queue.default.map((id, i) => [id, i]));
        const newShuffled = newPlayOrder.map((id) => position.get(id)!);
        if (!sameIds(newShuffled, queue.shuffled)) queue.shuffled = newShuffled;
        if (currentId !== undefined) player.index = newPlayOrder.indexOf(currentId);
    } else if (currentId !== undefined) {
        player.index = newDefault.indexOf(currentId);
    }
}

const initialState: State = {
    hydrated: false,
    player: {
        crossfadeDuration: 5,
        crossfadeStyle: CrossfadeStyle.EQUAL_POWER,
        index: -1,
        muted: false,
        pauseOnNextSongEnd: false,
        playerNum: 1,
        repeat: PlayerRepeat.NONE,
        shuffle: PlayerShuffle.NONE,
        speed: 1,
        status: PlayerStatus.PAUSED,
        transitionType: PlayerStyle.GAPLESS,
        volume: 30,
    },
    queue: {
        default: [],
        priority: [],
        shuffled: [],
        songs: {},
    },
};

export const usePlayerStoreBase = createWithEqualityFn<PlayerState>()(
    persist(
        subscribeWithSelector(
            immer((set, get) => ({
                addToQueueByType: (items, playType, playSongId) => {
                    if (
                        (playType === Play.NEXT || playType === Play.NEXT_SHUFFLE) &&
                        isUpNextQueueEnabled() &&
                        get().getCurrentSong()
                    ) {
                        const selectedItems =
                            playType === Play.NEXT_SHUFFLE
                                ? selectShuffledQueueSongs(items, getShuffleAllSongLimit()).songs
                                : items.map(toQueueSong);
                        const ids = selectedItems.map((item) => item._uniqueId);
                        set((state) => {
                            for (const item of selectedItems) {
                                state.queue.songs[item._uniqueId] = item;
                            }

                            const shuffle = isShuffleEnabled(state);
                            const playOrder = shuffle
                                ? state.queue.shuffled.map((i) => state.queue.default[i])
                                : state.queue.default;
                            const lastUpNext =
                                state.queue.priority[state.queue.priority.length - 1];
                            const lastUpNextPos =
                                lastUpNext === undefined ? -1 : playOrder.indexOf(lastUpNext);
                            const insertPos =
                                lastUpNextPos === -1 ? state.player.index + 1 : lastUpNextPos + 1;

                            if (shuffle) {
                                const oldQueueLength = state.queue.default.length;
                                const newIndexes = ids.map((_, i) => oldQueueLength + i);
                                state.queue.default = [...state.queue.default, ...ids];
                                state.queue.shuffled = [
                                    ...state.queue.shuffled.slice(0, insertPos),
                                    ...newIndexes,
                                    ...state.queue.shuffled.slice(insertPos),
                                ];
                            } else {
                                state.queue.default = [
                                    ...state.queue.default.slice(0, insertPos),
                                    ...ids,
                                    ...state.queue.default.slice(insertPos),
                                ];
                            }

                            state.queue.priority = [...state.queue.priority, ...ids];
                            syncUpNext(state);
                        });
                        return;
                    }

                    switch (playType) {
                        case Play.LAST:
                        case Play.LAST_SHUFFLE:
                        case Play.NEXT:
                        case Play.NEXT_SHUFFLE: {
                            const batch =
                                playType === Play.LAST_SHUFFLE || playType === Play.NEXT_SHUFFLE
                                    ? selectShuffledQueueSongs(items, getShuffleAllSongLimit())
                                          .songs
                                    : items.map(toQueueSong);
                            set((state) => insertQueueBatch(state, batch, playType));
                            break;
                        }
                        case Play.NOW: {
                            const songs = items.map(toQueueSong);
                            const target = playSongId
                                ? songs.find((item) => item.id === playSongId)?._uniqueId
                                : undefined;
                            replaceQueue(get(), songs, target, false, set);
                            break;
                        }
                        case Play.SHUFFLE: {
                            const prev = get();
                            const { hasTarget, songs } = selectShuffledQueueSongs(
                                items,
                                getShuffleAllSongLimit(),
                                playSongId,
                            );
                            replaceQueue(
                                prev,
                                songs,
                                hasTarget ? songs[0]._uniqueId : undefined,
                                true,
                                set,
                            );
                            break;
                        }
                    }
                },
                addToQueueByUniqueId: (items, uniqueId, edge, playSongId, pinAboveUpNext) => {
                    const newItems = items.map(toQueueSong);
                    const newUniqueIds = newItems.map((item) => item._uniqueId);

                    // Find the target song's uniqueId if playSongId is provided
                    const targetSongUniqueId = playSongId
                        ? newItems.find((item) => item.id === playSongId)?._uniqueId
                        : undefined;
                    const currentSongUniqueId = get().getCurrentSong()?._uniqueId;

                    set((state) => {
                        const { player, queue } = state;
                        for (const item of newItems) queue.songs[item._uniqueId] = item;

                        const at = dropPosition(queue.default, uniqueId, edge);
                        const count = newUniqueIds.length;
                        queue.default = [
                            ...queue.default.slice(0, at),
                            ...newUniqueIds,
                            ...queue.default.slice(at),
                        ];

                        if (player.shuffle !== PlayerShuffle.TRACK) {
                            if (at <= player.index) player.index += count;
                            recalculatePlayerIndex(state, queue.default);
                        } else if (currentSongUniqueId) {
                            queue.shuffled = addIndexesToShuffled(
                                adjustShuffledIndexesForInsertion(queue.shuffled, at, count),
                                player.index,
                                newUniqueIds.map((_, i) => at + i),
                            );
                            const index = queue.default.indexOf(currentSongUniqueId);
                            const position = queue.shuffled.indexOf(index);
                            if (index !== -1 && position !== -1) player.index = position;
                        } else {
                            queue.shuffled = generateShuffledIndexes(queue.default.length);
                        }
                        regroupUpNext(state, currentSongUniqueId, newUniqueIds, pinAboveUpNext);
                    });

                    if (targetSongUniqueId) {
                        const index = get()
                            .getQueue()
                            .items.findIndex((item) => item._uniqueId === targetSongUniqueId);
                        if (index !== -1) playQueueIndex(set, index, targetSongUniqueId);
                    }
                },
                clearQueue: () => {
                    set((state) => {
                        state.player.index = -1;
                        state.queue.default = [];
                        state.queue.priority = [];
                        state.queue.shuffled = [];
                        state.queue.songs = {};
                    });
                },
                clearSelected: (items: QueueSong[]) => {
                    set((state) => {
                        const currentUniqueId = state.getCurrentSong()?._uniqueId;
                        const prevPlaybackIndex = state.player.index;
                        const uniqueIds = new Set(items.map((item) => item._uniqueId));
                        const activeRemoved =
                            currentUniqueId !== undefined && uniqueIds.has(currentUniqueId);

                        const indexesToRemove = new Set<number>();

                        state.queue.default.forEach((id, index) => {
                            if (uniqueIds.has(id)) {
                                indexesToRemove.add(index);
                            }
                        });

                        state.queue.default = state.queue.default.filter(
                            (id) => !uniqueIds.has(id),
                        );

                        if (isShuffleEnabled(state)) {
                            // Remove indexes from shuffled array and adjust remaining indexes
                            const newShuffled = state.queue.shuffled
                                .filter((idx) => !indexesToRemove.has(idx))
                                .map((idx) => {
                                    // Count how many removed indexes are before this index
                                    let adjustment = 0;
                                    for (const removedIdx of indexesToRemove) {
                                        if (removedIdx < idx) {
                                            adjustment++;
                                        }
                                    }
                                    return idx - adjustment;
                                });
                            state.queue.shuffled = newShuffled;
                        } else {
                            state.queue.shuffled = [];
                        }

                        cleanupOrphanedSongs(state);

                        const newLen = playbackLength(state);
                        if (newLen === 0) {
                            state.player.index = 0;
                            state.player.status = PlayerStatus.STOPPED;
                            state.queue.priority = [];
                            return;
                        }

                        if (activeRemoved) {
                            state.player.index = Math.min(
                                Math.max(0, prevPlaybackIndex),
                                newLen - 1,
                            );
                        } else {
                            recalculatePlayerIndex(state, state.queue.default);
                        }
                        syncUpNext(state);
                    });
                },
                decreaseVolume: (value: number) => {
                    set((state) => {
                        state.player.volume = Math.max(0, state.player.volume - value);
                    });
                },
                getCurrentSong: () => {
                    const state = get();
                    return getSongAtQueueIndex(state.queue, resolveQueueIndex(state));
                },
                getPlayerData: () => resolvePlayerData(get()),
                getQueue: (groupBy?: QueueGroupingProperty) => {
                    const queue = get().getQueueOrder();

                    if (!groupBy) {
                        return queue;
                    }

                    // Track groups in order of appearance
                    const groups: { count: number; name: string }[] = [];
                    const seenGroups = new Set<string>();

                    // Process items and build groups in order
                    queue.items.forEach((item) => {
                        const groupValue = String(item[groupBy] || 'Unknown');

                        if (!seenGroups.has(groupValue)) {
                            seenGroups.add(groupValue);
                            groups.push({ count: 1, name: groupValue });
                        } else {
                            // Find the last occurrence of this group value
                            const lastIndex = [...groups]
                                .reverse()
                                .findIndex((g) => g.name === groupValue);
                            if (lastIndex === -1) return;

                            // If the previous group is different, create a new group
                            const previousGroup = groups[groups.length - 1];
                            if (previousGroup.name !== groupValue) {
                                groups.push({ count: 1, name: groupValue });
                            } else {
                                // Increment the count of the last matching group
                                groups[groups.length - 1].count++;
                            }
                        }
                    });

                    return { groups, items: queue.items };
                },
                getQueueOrder: () => {
                    const state = get();
                    const songs = state.queue.songs;
                    const defaultIds = state.queue.default;
                    const defaultQueue: QueueSong[] = [];

                    for (const id of defaultIds) {
                        const song = songs[id];
                        if (song) defaultQueue.push(song);
                    }

                    // Always return original order (shuffle only affects playback, not display)
                    return {
                        groups: [{ count: defaultQueue.length, name: 'All' }],
                        items: defaultQueue,
                    };
                },
                increaseVolume: (value: number) => {
                    set((state) => {
                        state.player.volume = Math.min(100, state.player.volume + value);
                    });
                },
                isFirstTrackInQueue: () => get().player.index === 0,
                isLastTrackInQueue: () => get().player.index === playbackLength(get()) - 1,
                mediaAutoNext: () => {
                    const stateSnapshot = get();
                    if (playbackLength(stateSnapshot) === 0) {
                        set((state) => {
                            state.player.index = 0;
                            state.player.status = PlayerStatus.STOPPED;
                            state.player.pauseOnNextSongEnd = false;
                            setTimestampStore(0);
                        });
                        return resolvePlayerData(get());
                    }
                    const currentIndex = stateSnapshot.player.index;
                    const player = stateSnapshot.player;
                    const repeat = player.repeat;
                    const { nextIndex: nextPlaybackIndex, shouldStop } =
                        calculateNextIndex(stateSnapshot);

                    const isRepeatOneSameTrack =
                        repeat === PlayerRepeat.ONE && nextPlaybackIndex === currentIndex;
                    // Dual web players alternate for gapless/crossfade between tracks. Repeat-one
                    // replays the same track — keep playerNum so Chromium stays bound to the same
                    // <audio> element and hardware media keys keep working.
                    const pauseOnNext = player.pauseOnNextSongEnd;
                    const newStatus = shouldStop
                        ? PlayerStatus.STOPPED
                        : pauseOnNext
                          ? PlayerStatus.PAUSED
                          : PlayerStatus.PLAYING;
                    set((state) => {
                        state.player.index = nextPlaybackIndex;
                        if (!isRepeatOneSameTrack && newStatus === PlayerStatus.PLAYING) {
                            state.player.playerNum = player.playerNum === 1 ? 2 : 1;
                        }
                        setTimestampStore(0);
                        state.player.status = newStatus;

                        if (pauseOnNext) {
                            state.player.pauseOnNextSongEnd = false;
                        }

                        syncUpNext(state);
                    });

                    if (shouldStop) {
                        eventEmitter.emit('PLAYER_SEEK_TO_TIMESTAMP', { timestamp: 0 });
                        emitPlayerStop(get, true);
                    }

                    if (isRepeatOneSameTrack) {
                        eventEmitter.emit('PLAYER_REPEATED', {
                            index: nextPlaybackIndex,
                        });
                    }

                    const updatedState = get();
                    return resolvePlayerData(updatedState);
                },
                mediaNext: (toNextAlbum) => {
                    const state = get();
                    if (playbackLength(state) === 0) {
                        set((draft) => {
                            draft.player.index = 0;
                            draft.player.status = PlayerStatus.STOPPED;
                            draft.player.playerNum = 1;
                            setTimestampStore(0);
                        });
                        return;
                    }
                    const { index: currentIndex, repeat } = state.player;
                    const next = calculateNextIndex(state, true);
                    let { nextIndex } = next;
                    const { shouldStop } = next;

                    if (toNextAlbum && repeat !== PlayerRepeat.ONE && !shouldStop) {
                        const queue = state.getQueueOrder();
                        const currentItem = queue.items[currentIndex];
                        if (currentItem) {
                            const [start, end] = findLastAlbumRange(queue.items);
                            const isOnLastAlbum = start <= currentIndex && currentIndex <= end;
                            if (isOnLastAlbum) {
                                const nextIndexWithNextAlbum = queue.items.findIndex(
                                    (i) => i.albumId !== currentItem.albumId,
                                );

                                nextIndex = Math.max(0, nextIndexWithNextAlbum);
                            } else {
                                const queueStartingFromCurrent = queue.items.slice(currentIndex);
                                const nextIndexWithNextAlbum = queueStartingFromCurrent.findIndex(
                                    (i) => i.albumId !== currentItem.albumId,
                                );
                                nextIndex =
                                    nextIndexWithNextAlbum === -1
                                        ? nextIndex
                                        : nextIndexWithNextAlbum +
                                          (queue.items.length - queueStartingFromCurrent.length);
                            }
                        }
                    }

                    if (shouldStop) {
                        set((state) => {
                            state.player.index = nextIndex;
                            state.player.status = PlayerStatus.STOPPED;
                            state.player.playerNum = 1;
                            setTimestampStore(0);
                        });
                        eventEmitter.emit('PLAYER_SEEK_TO_TIMESTAMP', { timestamp: 0 });
                        emitPlayerStop(get, true);
                        return;
                    }

                    skipTo(set, nextIndex);

                    eventEmitter.emit('MEDIA_NEXT', {
                        currentIndex,
                        nextIndex: get().player.index,
                    });
                },
                mediaPause: () => {
                    set((state) => {
                        state.player.status = PlayerStatus.PAUSED;
                    });
                },
                mediaPlay: (id) => {
                    const index = id ? get().queue.default.indexOf(id) : -1;
                    if (index !== -1) return playQueueIndex(set, index, id);
                    set((state) => {
                        state.player.status = PlayerStatus.PLAYING;
                    });
                },
                mediaPlayByIndex: (index) => {
                    const { queue } = get();
                    if (index === -1 || index >= queue.default.length) return get().mediaPause();
                    playQueueIndex(set, index, getSongAtQueueIndex(queue, index)?._uniqueId);
                },
                mediaPrevious: (toPreviousAlbum) => {
                    const stateSnapshot = get();
                    if (playbackLength(stateSnapshot) === 0) {
                        set((state) => {
                            state.player.index = 0;
                            state.player.status = PlayerStatus.STOPPED;
                            state.player.playerNum = 1;
                            setTimestampStore(0);
                        });
                        return;
                    }
                    const currentIndex = stateSnapshot.player.index;
                    const player = stateSnapshot.player;
                    const currentTimestamp = useTimestampStoreBase.getState().timestamp;
                    const isFirstTrack = currentIndex === 0;

                    // If timestamp is greater than 10 seconds, restart current song
                    if (currentTimestamp > 10) {
                        eventEmitter.emit('PLAYER_SEEK_TO_TIMESTAMP', { timestamp: 0 });
                        return;
                    }

                    let previousIndex: number;

                    if (player.repeat === PlayerRepeat.ALL && isFirstTrack) {
                        // Repeat all: wrap to last track when on first track
                        previousIndex = stateSnapshot.queue.default.length - 1;
                    } else if (player.repeat === PlayerRepeat.NONE && isFirstTrack) {
                        // Repeat none: stay on first track if already there
                        previousIndex = currentIndex;
                    } else if (toPreviousAlbum) {
                        const queue = stateSnapshot.getQueueOrder();
                        previousIndex = Math.max(
                            0,
                            findIndexWithPreviousAlbum(queue.items, currentIndex),
                        );
                    } else {
                        // Otherwise, go to previous track
                        previousIndex = Math.max(0, currentIndex - 1);
                    }

                    skipTo(set, previousIndex);

                    eventEmitter.emit('MEDIA_PREV', {
                        currentIndex,
                        prevIndex: get().player.index,
                    });
                },
                mediaSeekToTimestamp: (timestamp: number) => {
                    // See mediaSkipBackward: update the timestamp store right away to
                    // avoid the stale-read left by the ~500ms engine poll.
                    setTimestampStore(timestamp);
                    eventEmitter.emit('PLAYER_SEEK_TO_TIMESTAMP', { timestamp });
                },
                mediaSkipBackward: (offset?: number) => {
                    const offsetFromSettings =
                        useSettingsStore.getState().general.skipButtons.skipBackwardSeconds;
                    const timeToSkip = offset ?? offsetFromSettings ?? 5;
                    const currentTimestamp = useTimestampStoreBase.getState().timestamp;
                    const newTimestamp = Math.max(0, currentTimestamp - timeToSkip);

                    // Update the timestamp store right away so the UI and any
                    // subsequent seek compute from the new position instead of the
                    // stale value left by the ~500ms engine poll (otherwise mashing
                    // the seek keys repeatedly lands on the same time).
                    setTimestampStore(newTimestamp);
                    eventEmitter.emit('PLAYER_SEEK_TO_TIMESTAMP', { timestamp: newTimestamp });
                },
                mediaSkipForward: (offset?: number) => {
                    const state = get();
                    const currentTrack = getSongAtQueueIndex(state.queue, resolveQueueIndex(state));
                    const duration = currentTrack?.duration;
                    const offsetFromSettings =
                        useSettingsStore.getState().general.skipButtons.skipForwardSeconds;
                    const timeToSkip = offset ?? offsetFromSettings ?? 5;

                    if (!duration) {
                        return;
                    }

                    const currentTimestamp = useTimestampStoreBase.getState().timestamp;
                    const newTimestamp = Math.min(
                        duration / 1000 - 1,
                        currentTimestamp + timeToSkip,
                    );

                    // See mediaSkipBackward: update the timestamp store right away to
                    // avoid the stale-read left by the ~500ms engine poll.
                    setTimestampStore(newTimestamp);
                    eventEmitter.emit('PLAYER_SEEK_TO_TIMESTAMP', { timestamp: newTimestamp });
                },
                mediaStop: (options?: { reset?: boolean }) => {
                    const reset = options?.reset !== false;
                    set((state) => {
                        state.player.status = PlayerStatus.STOPPED;
                        if (reset) {
                            setTimestampStore(0);
                        }
                    });

                    if (reset) {
                        eventEmitter.emit('PLAYER_SEEK_TO_TIMESTAMP', { timestamp: 0 });
                    }

                    emitPlayerStop(get, reset);
                },
                mediaToggleMute: () => {
                    set((state) => {
                        state.player.muted = !state.player.muted;
                    });
                },
                mediaTogglePlayPause: () => {
                    // Restarting from STOPPED (e.g. end of queue) needs a full play
                    // event so the engine can reload the current track.
                    const wasStopped = get().player.status === PlayerStatus.STOPPED;

                    set((state) => {
                        if (state.player.status === PlayerStatus.PLAYING) {
                            state.player.status = PlayerStatus.PAUSED;
                        } else {
                            state.player.status = PlayerStatus.PLAYING;
                        }
                    });

                    if (wasStopped) {
                        const state = get();
                        const song = state.getCurrentSong();
                        const { index } = state.player;
                        if (song && index >= 0)
                            eventEmitter.emit('PLAYER_PLAY', { id: song._uniqueId, index });
                    }
                },
                moveSelectedTo: (items, uniqueId, edge, pinAboveUpNext) => {
                    set((state) => moveSelection(state, items, { edge, pinAboveUpNext, uniqueId }));
                },
                moveSelectedToBottom: (items) => {
                    set((state) => moveSelection(state, items, 'bottom'));
                },
                moveSelectedToNext: (items) => {
                    set((state) => moveSelection(state, items, 'next'));
                },
                moveSelectedToTop: (items) => {
                    set((state) => moveSelection(state, items, 'top'));
                },
                replaceShuffledTail: (expectedCurrentUniqueId: string, items: Song[]) => {
                    const prev = get();
                    const current = prev.getCurrentSong();
                    if (!current || current._uniqueId !== expectedCurrentUniqueId) {
                        return;
                    }

                    const limit = Math.max(0, getShuffleAllSongLimit() - 1);
                    const candidates = items.filter((item) => item.id !== current.id);
                    const tailSongs = sampleShuffled(candidates, limit).map(toQueueSong);
                    const tailIds = tailSongs.map((item) => item._uniqueId);

                    const keptSongs: Record<string, QueueSong> = {
                        [current._uniqueId]: current,
                    };
                    for (const id of prev.queue.priority) {
                        const existing = prev.queue.songs[id];
                        if (existing && id !== current._uniqueId) {
                            keptSongs[id] = existing;
                        }
                    }
                    for (const item of tailSongs) {
                        keptSongs[item._uniqueId] = item;
                    }

                    const nextDefault = [current._uniqueId, ...tailIds, ...prev.queue.priority];
                    const nextShuffled = [
                        0,
                        ...shuffleInPlace(Array.from({ length: tailIds.length }, (_, i) => i + 1)),
                    ];

                    const nextDraft = {
                        player: {
                            ...prev.player,
                            index: 0,
                        },
                        queue: {
                            default: nextDefault,
                            priority: [...prev.queue.priority],
                            shuffled: nextShuffled,
                            songs: keptSongs,
                        },
                    };
                    syncUpNext(nextDraft);
                    set(nextDraft);
                },
                setQueue: (items, index, position) => {
                    const newItems = items.map(toQueueSong);
                    const newUniqueIds = newItems.map((item) => item._uniqueId);
                    const prev = get();
                    const nextSongs: Record<string, QueueSong> = {};
                    for (const item of newItems) {
                        nextSongs[item._uniqueId] = item;
                    }
                    const nextDraft = {
                        player: {
                            ...prev.player,
                            index: index ?? 0,
                            playerNum: 1 as const,
                            status: PlayerStatus.PLAYING,
                        },
                        queue: {
                            ...prev.queue,
                            default: newUniqueIds,
                            priority: [...prev.queue.priority],
                            songs: nextSongs,
                        },
                    };
                    syncUpNext(nextDraft);
                    set(nextDraft);

                    eventEmitter.emit('QUEUE_RESTORED', {
                        data: items,
                        index: index ?? 0,
                        position: position ?? 0,
                    });
                },
                ...initialState,
                setCrossfadeDuration: (duration: number) => {
                    set((state) => {
                        const normalizedDuration = Math.max(3, Math.min(21, duration));
                        state.player.crossfadeDuration = normalizedDuration;
                    });
                },
                setCrossfadeStyle: (style: CrossfadeStyle) => {
                    set((state) => {
                        state.player.crossfadeStyle = style;
                    });
                },
                setPauseOnNextSongEnd: (value: boolean) => {
                    set((state) => {
                        state.player.pauseOnNextSongEnd = value;
                    });
                },
                setRepeat: (repeat: PlayerRepeat) => {
                    set((state) => {
                        state.player.repeat = repeat;
                    });
                },
                setShuffle: (shuffle) => {
                    set((state) => {
                        if (shuffle === PlayerShuffle.TRACK) {
                            const { player, queue } = state;
                            queue.shuffled = generateShuffledIndexes(queue.default.length);
                            const position = queue.shuffled.indexOf(player.index);
                            if (position !== -1) player.index = position;
                        } else {
                            clearShuffle(state);
                        }
                        state.player.shuffle = shuffle;
                        cleanupOrphanedSongs(state);
                        syncUpNext(state);
                    });
                },
                setSpeed: (speed: number) => {
                    set((state) => {
                        const normalizedSpeed = Math.max(0.5, Math.min(2, speed));
                        state.player.speed = normalizedSpeed;
                    });
                },
                setTransitionType: (transitionType: PlayerStyle) => {
                    set((state) => {
                        state.player.transitionType = transitionType;
                    });
                },
                setVolume: (volume: number) => {
                    set((state) => {
                        state.player.volume = Math.min(100, Math.max(0, volume));
                    });
                },
                shuffle: () => {
                    set((state) => {
                        const currentUniqueId = state.getCurrentSong()?._uniqueId;
                        if (state.player.shuffle === PlayerShuffle.TRACK) {
                            state.queue.shuffled = generateShuffledIndexes(
                                state.queue.default.length,
                            );
                            if (currentUniqueId) {
                                const defaultIdx = state.queue.default.indexOf(currentUniqueId);
                                const shuffledIdx =
                                    defaultIdx !== -1
                                        ? state.queue.shuffled.indexOf(defaultIdx)
                                        : -1;
                                if (shuffledIdx !== -1) {
                                    state.player.index = shuffledIdx;
                                }
                            }
                        }
                        syncUpNext(state);
                    });
                },
                shuffleAll: () => {
                    set((state) => {
                        const currentSong = state.getCurrentSong();
                        const currentUniqueId = currentSong?._uniqueId;

                        // If there's a current song playing, keep it in place
                        if (currentUniqueId) {
                            const currentQueueIndex = state.queue.default.findIndex(
                                (id) => id === currentUniqueId,
                            );

                            if (currentQueueIndex !== -1) {
                                const beforeItems = state.queue.default.slice(0, currentQueueIndex);
                                const afterItems = state.queue.default.slice(currentQueueIndex + 1);

                                const shuffledBefore = shuffleInPlace([...beforeItems]);
                                const shuffledAfter = shuffleInPlace([...afterItems]);

                                state.queue.default = [
                                    ...shuffledBefore,
                                    currentUniqueId,
                                    ...shuffledAfter,
                                ];
                            } else {
                                // Current song not in default queue, just shuffle everything
                                state.queue.default = shuffleInPlace([...state.queue.default]);
                            }
                        } else {
                            // No current song, shuffle everything
                            state.queue.default = shuffleInPlace([...state.queue.default]);
                        }

                        // Regenerate shuffled indexes if shuffle is enabled
                        regenerateShuffledIndexesIfNeeded(state, currentUniqueId);
                        if (!isShuffleEnabled(state) && currentUniqueId) {
                            const defaultIdx = state.queue.default.indexOf(currentUniqueId);
                            if (defaultIdx !== -1) {
                                state.player.index = defaultIdx;
                            }
                        }
                        syncUpNext(state);
                    });
                },
                shuffleSelected: (items: QueueSong[]) => {
                    set((state) => {
                        const currentUniqueId = state.getCurrentSong()?._uniqueId;
                        const itemUniqueIds = items.map((item) => item._uniqueId);

                        // Find positions of selected items in the default queue
                        const selectedPositions = itemUniqueIds
                            .map((id) => state.queue.default.findIndex((i) => i === id))
                            .filter((idx) => idx !== -1)
                            .sort((a, b) => a - b); // Sort to maintain order

                        if (selectedPositions.length === 0) {
                            return;
                        }

                        // Get the selected items in their current order
                        const selectedItems = selectedPositions.map(
                            (pos) => state.queue.default[pos],
                        );

                        // Shuffle the selected items
                        const shuffledItems = shuffleInPlace([...selectedItems]);

                        // Rebuild the default queue with shuffled selected items
                        const newDefaultQueue = [...state.queue.default];
                        selectedPositions.forEach((pos, i) => {
                            newDefaultQueue[pos] = shuffledItems[i];
                        });

                        state.queue.default = newDefaultQueue;

                        // Regenerate shuffled indexes if shuffle is enabled
                        regenerateShuffledIndexesIfNeeded(state, currentUniqueId);
                        if (!isShuffleEnabled(state) && currentUniqueId) {
                            const defaultIdx = state.queue.default.indexOf(currentUniqueId);
                            if (defaultIdx !== -1) {
                                state.player.index = defaultIdx;
                            }
                        }
                        syncUpNext(state);
                    });
                },
                toggleRepeat: () => {
                    set((state) => {
                        if (state.player.repeat === PlayerRepeat.NONE) {
                            state.player.repeat = PlayerRepeat.ONE;
                        } else if (state.player.repeat === PlayerRepeat.ONE) {
                            state.player.repeat = PlayerRepeat.ALL;
                        } else {
                            state.player.repeat = PlayerRepeat.NONE;
                        }
                    });
                },
                toggleShuffle: () => {
                    set((state) => {
                        const { player, queue } = state;
                        if (player.shuffle === PlayerShuffle.TRACK) {
                            clearShuffle(state);
                        } else {
                            // Unlike setShuffle, toggling starts the new order at the current song.
                            const length = queue.default.length;
                            const target =
                                player.index >= 0 && player.index < length ? player.index : -1;
                            queue.shuffled = shuffledWithTarget(length, target);
                            if (target !== -1) player.index = 0;
                        }
                        player.shuffle =
                            player.shuffle === PlayerShuffle.NONE
                                ? PlayerShuffle.TRACK
                                : PlayerShuffle.NONE;
                        syncUpNext(state);
                    });
                },
            })),
        ),
        {
            merge: (persistedState: any, currentState: any) => {
                const merged = merge(currentState, persistedState);

                if (merged.player) {
                    merged.player.volume = Math.min(100, Math.max(0, merged.player.volume));
                }

                return merged;
            },
            migrate: async (persistedState, oldVersion) => {
                if (oldVersion < 3) {
                    return {} as PlayerState;
                }

                if (oldVersion === 3) {
                    await migratePlayerStorePersist('player-store');
                    return persistedState as Partial<PlayerState>;
                }

                return persistedState as Partial<PlayerState>;
            },
            name: 'player-store',
            onRehydrateStorage: () => (state) => {
                if (!state) return;
                const playback = useSettingsStore.getState().playback;
                if (playback.previousLocalVolume !== undefined) {
                    state.player.volume = Math.min(100, Math.max(0, playback.previousLocalVolume));
                }
                usePlayerStoreBase.setState({ hydrated: true });
            },
            partialize: (state) => {
                const shouldRestorePlayQueue = useSettingsStore.getState().general.resume;

                // Exclude playerNum and status from stored player object
                // These are not needed to be stored since they are ephemeral properties
                // Note: timestamp is now in a separate store and doesn't need to be excluded here
                const excludedPlayerKeys = ['playerNum', 'status'];

                // If we're not restoring the play queue, we don't need the index property
                // (it is meaningless without the queue)
                if (!shouldRestorePlayQueue) {
                    excludedPlayerKeys.push('index');
                }

                const player = Object.fromEntries(
                    Object.entries(state.player).filter(
                        ([key]) => !excludedPlayerKeys.includes(key),
                    ),
                ) as typeof state.player;

                if (!shouldRestorePlayQueue) {
                    return { player };
                }

                // Queue pruning and IDB writes are handled in `playerStoreStorage` so we only
                // serialize the large queue when the queue slice reference actually changes.
                return { player, queue: state.queue };
            },
            storage: playerStoreStorage,
            version: 4,
        },
    ),
);

export const usePlayerStore = createSelectors(usePlayerStoreBase);

export const usePlayerActions = () => {
    const actions = usePlayerStoreBase(
        useShallow((state) => ({
            addToQueueByType: state.addToQueueByType,
            addToQueueByUniqueId: state.addToQueueByUniqueId,
            clearQueue: state.clearQueue,
            clearSelected: state.clearSelected,
            decreaseVolume: state.decreaseVolume,
            getQueue: state.getQueue,
            increaseVolume: state.increaseVolume,
            isFirstTrackInQueue: state.isFirstTrackInQueue,
            isLastTrackInQueue: state.isLastTrackInQueue,
            mediaAutoNext: state.mediaAutoNext,
            mediaNext: state.mediaNext,
            mediaPause: state.mediaPause,
            mediaPlay: state.mediaPlay,
            mediaPlayByIndex: state.mediaPlayByIndex,
            mediaPrevious: state.mediaPrevious,
            mediaSeekToTimestamp: state.mediaSeekToTimestamp,
            mediaSkipBackward: state.mediaSkipBackward,
            mediaSkipForward: state.mediaSkipForward,
            mediaStop: state.mediaStop,
            mediaToggleMute: state.mediaToggleMute,
            mediaTogglePlayPause: state.mediaTogglePlayPause,
            moveSelectedTo: state.moveSelectedTo,
            moveSelectedToBottom: state.moveSelectedToBottom,
            moveSelectedToNext: state.moveSelectedToNext,
            moveSelectedToTop: state.moveSelectedToTop,
            replaceShuffledTail: state.replaceShuffledTail,
            setCrossfadeDuration: state.setCrossfadeDuration,
            setCrossfadeStyle: state.setCrossfadeStyle,
            setPauseOnNextSongEnd: state.setPauseOnNextSongEnd,
            setQueue: state.setQueue,
            setRepeat: state.setRepeat,
            setShuffle: state.setShuffle,
            setSpeed: state.setSpeed,
            setTransitionType: state.setTransitionType,
            setVolume: state.setVolume,
            shuffle: state.shuffle,
            shuffleAll: state.shuffleAll,
            shuffleSelected: state.shuffleSelected,
            toggleRepeat: state.toggleRepeat,
            toggleShuffle: state.toggleShuffle,
        })),
    );

    return useMemo(
        () => ({
            ...actions,
            setTimestamp: setTimestampStore,
        }),
        [actions],
    );
};

export type AddToQueueByPlayType = Play;

export type AddToQueueByUniqueId = {
    edge: 'bottom' | 'left' | 'right' | 'top' | null;
    pinAboveUpNext?: boolean;
    uniqueId: string;
};

export type AddToQueueOptions = {
    filter?: (song: Song) => boolean;
    skipConfirmation?: boolean;
};

export type AddToQueueType = AddToQueueByPlayType | AddToQueueByUniqueId;

export async function addToQueueByData(type: AddToQueueType, data: Song[]) {
    const items = data.map(toQueueSong);

    if (typeof type === 'string') {
        usePlayerStoreBase.getState().addToQueueByType(items, type);
    } else {
        const normalizedEdge = type.edge === 'top' ? 'top' : 'bottom';
        usePlayerStoreBase
            .getState()
            .addToQueueByUniqueId(
                items,
                type.uniqueId,
                normalizedEdge,
                undefined,
                type.pinAboveUpNext,
            );
    }
}

export const subscribePlayerQueue = (
    onChange: (queue: QueueData, prevQueue: QueueData) => void,
) => {
    return usePlayerStoreBase.subscribe(
        (state) => state.queue,
        (queue, prevQueue) => {
            onChange(queue, prevQueue);
        },
    );
};

export const subscribeCurrentTrack = (
    onChange: (
        properties: { index: number; song: QueueSong | undefined },
        prev: { index: number; song: QueueSong | undefined },
    ) => void,
) => {
    return usePlayerStoreBase.subscribe(
        (state) => {
            const index = resolveQueueIndex(state);
            return { index, song: getSongAtQueueIndex(state.queue, index) };
        },
        (song, prevSong) => {
            onChange(song, prevSong);
        },
        {
            equalityFn: (a, b) => {
                return a.song?._uniqueId === b.song?._uniqueId;
            },
        },
    );
};

export const subscribeNextSongInsertion = (onChange: (song: QueueSong | undefined) => void) => {
    return usePlayerStoreBase.subscribe(
        (state) => {
            const queueIndex = resolveQueueIndex(state);
            const currentSong = getSongAtQueueIndex(state.queue, queueIndex);
            const nextSong = getNextSongInQueue(state, state.player.index, queueIndex);

            return {
                currentUniqueId: currentSong?._uniqueId,
                nextSong,
            };
        },
        (current, prev) => {
            if (!prev) {
                return;
            }

            // Still on the same track, but the upcoming song changed (queue edit: insert, reorder, etc.).
            // Do not require the current track's queue index to stay fixed — e.g. inserting *before* the
            // current item shifts its index in `queue.default`, and the old check missed that case.
            const sameTrackStillPlaying =
                current.currentUniqueId !== undefined &&
                current.currentUniqueId === prev.currentUniqueId;

            if (sameTrackStillPlaying && current.nextSong?._uniqueId !== prev.nextSong?._uniqueId) {
                onChange(current.nextSong);
            }
        },
        {
            // Always allow the subscription to fire so we can check conditions in the callback
            equalityFn: () => false,
        },
    );
};

function subscribePlayerField<K extends keyof State['player']>(key: K) {
    type Change = Pick<State['player'], K>;
    const property = (value: State['player'][K]) => ({ [key]: value }) as Change;
    return (onChange: (current: Change, previous: Change) => void) =>
        usePlayerStoreBase.subscribe(
            (state) => state.player[key],
            (value, previous) => onChange(property(value), property(previous)),
        );
}

export const subscribePlayerVolume = subscribePlayerField('volume');
export const subscribePlayerStatus = subscribePlayerField('status');
export const subscribePlayerMute = subscribePlayerField('muted');
export const subscribePlayerSpeed = subscribePlayerField('speed');
export const subscribePlayerRepeat = subscribePlayerField('repeat');
export const subscribePlayerShuffle = subscribePlayerField('shuffle');

export const subscribeQueueCleared = (onChange: () => void) => {
    return usePlayerStoreBase.subscribe(
        (state) => state.queue,
        (queue, prevQueue) => {
            // Detect if queue became empty
            const wasNotEmpty = prevQueue.default.length > 0;
            const isEmpty = queue.default.length === 0;

            if (wasNotEmpty && isEmpty) {
                onChange();
            }
        },
    );
};

export const usePlayerProperties = () => {
    return usePlayerStoreBase(
        useShallow((state) => ({
            crossfadeDuration: state.player.crossfadeDuration,
            crossfadeStyle: state.player.crossfadeStyle,
            isMuted: state.player.muted,
            playerNum: state.player.playerNum,
            repeat: state.player.repeat,
            shuffle: state.player.shuffle,
            speed: state.player.speed,
            status: state.player.status,
            transitionType: state.player.transitionType,
            volume: state.player.volume,
        })),
    );
};

export const usePlayerData = (): PlayerData => {
    return usePlayerStoreBase(useShallow((state) => resolvePlayerData(state)));
};

function patchMatchingQueueSongs(
    idSet: Set<string>,
    updater: (song: QueueSong) => QueueSong | undefined,
): void {
    const prev = usePlayerStoreBase.getState();
    const prevSongs = prev.queue.songs;
    let nextSongs: null | Record<string, QueueSong> = null;

    for (const uniqueId of Object.keys(prevSongs)) {
        const song = prevSongs[uniqueId];
        if (!song || !idSet.has(song.id)) {
            continue;
        }
        const updated = updater(song);
        if (!updated) {
            continue;
        }
        nextSongs ??= { ...prevSongs };
        nextSongs[uniqueId] = updated;
    }

    if (nextSongs) {
        usePlayerStoreBase.setState({
            queue: {
                ...prev.queue,
                songs: nextSongs,
            },
        });
    }
}

export const updateQueueFavorites = (ids: string[], favorite: boolean) => {
    if (ids.length === 0) return;
    patchMatchingQueueSongs(new Set(ids), (song) =>
        song.userFavorite === favorite ? undefined : { ...song, userFavorite: favorite },
    );
};

export const updateQueueRatings = (ids: string[], rating: null | number) => {
    if (ids.length === 0) return;
    patchMatchingQueueSongs(new Set(ids), (song) =>
        song.userRating === rating ? undefined : { ...song, userRating: rating },
    );
};

export const incrementQueuePlayCount = (ids: string[]) => {
    if (ids.length === 0) return;
    patchMatchingQueueSongs(new Set(ids), (song) => ({
        ...song,
        playCount: (song.playCount || 0) + 1,
    }));
};

export const updateQueueSong = (songId: string, updatedSong: Song) => {
    patchMatchingQueueSongs(new Set([songId]), (song) => ({
        ...updatedSong,
        _contextPlaylistId: song._contextPlaylistId,
        _uniqueId: song._uniqueId,
    }));
};

export const useCurrentPlaylistContextId = () => {
    return usePlayerStoreBase((state) => state.getCurrentSong()?._contextPlaylistId ?? null);
};

export const usePlayerMuted = () => {
    return usePlayerStoreBase((state) => state.player.muted);
};

export const usePlayerRepeat = () => {
    return usePlayerStoreBase((state) => state.player.repeat);
};

export const usePlayerShuffle = () => {
    return usePlayerStoreBase((state) => state.player.shuffle);
};

export const usePlayerStatus = () => {
    return usePlayerStoreBase((state) => state.player.status);
};

export const usePlayerHydrated = () => {
    return usePlayerStoreBase((state) => state.hydrated);
};

export const usePlayerVolume = () => {
    return usePlayerStoreBase((state) => state.player.volume);
};

export const usePlayerSpeed = () => {
    return usePlayerStoreBase((state) => state.player.speed);
};

export const usePlayerSong = () => {
    return usePlayerStoreBase(
        (state) => {
            return state.getCurrentSong();
        },
        (prev, next) => {
            return (
                prev?._uniqueId === next?._uniqueId &&
                prev?.userFavorite === next?.userFavorite &&
                prev?.userRating === next?.userRating
            );
        },
    );
};

export const usePlayerSongProperties = <T extends keyof QueueSong>(
    properties: T[],
): Partial<Pick<QueueSong, T>> => {
    return usePlayerStoreBase(
        useShallow((state) => {
            const song = state.getCurrentSong();
            if (!song) {
                return {};
            }

            const result = {} as Pick<QueueSong, T>;

            for (const prop of properties) {
                result[prop] = song[prop];
            }
            return result;
        }),
    );
};

type MoveDestination =
    | 'bottom'
    | 'next'
    | 'top'
    | {
          edge: 'bottom' | 'top';
          pinAboveUpNext?: boolean;
          uniqueId: string;
      };

function cleanupOrphanedSongs({ queue }: State) {
    const ids = new Set(queue.default);
    for (const id of Object.keys(queue.songs)) {
        if (!ids.has(id)) delete queue.songs[id];
    }
}

function clearShuffle(state: State) {
    state.player.index = resolveQueueIndex(state) ?? state.player.index;
    state.queue.shuffled = [];
}

function dropPosition(ids: string[], target: string, edge: 'bottom' | 'top') {
    const index = ids.indexOf(target);
    return Math.max(0, edge === 'top' ? index : index + 1);
}

function findIndexWithPreviousAlbum(queueItems: QueueSong[], currentIndex: number) {
    const currentItem = queueItems[currentIndex];
    if (!currentItem) {
        return -1;
    }
    const queueBeforeCurrent = queueItems.slice(0, currentIndex);

    const previousAlbumIdInQueue = queueBeforeCurrent.findLast(
        (i) => i.albumId !== currentItem.albumId,
    )?.albumId;

    let prevIndex = -1;

    if (previousAlbumIdInQueue) {
        for (let index = queueBeforeCurrent.length - 1; index > -1; index--) {
            const element = queueBeforeCurrent[index];
            if (element.albumId === previousAlbumIdInQueue) {
                prevIndex = index;
            }
            if (prevIndex > -1 && element.albumId !== previousAlbumIdInQueue) {
                break;
            }
        }
    }

    return prevIndex;
}

function findLastAlbumRange(queueItems: QueueSong[]) {
    const lastAlbumId = queueItems.at(-1)?.albumId;
    const rangeEnd = queueItems.length - 1;
    let rangeStart = rangeEnd;

    for (let index = rangeEnd; index > -1; index--) {
        const element = queueItems[index];
        rangeStart = index;
        if (element.albumId !== lastAlbumId) {
            break;
        }
    }

    return [rangeStart + 1, rangeEnd];
}

function moveSelection(state: PlayerState, items: QueueSong[], destination: MoveDestination) {
    const { player, queue } = state;
    const currentId = state.getCurrentSong()?._uniqueId;
    const ids = items.map((item) => item._uniqueId);
    const moved = new Set(ids);
    const drop = typeof destination === 'object' ? destination : undefined;
    const existing = drop && new Set(Object.keys(queue.songs));
    for (const item of items) {
        if (!existing?.has(item._uniqueId)) queue.songs[item._uniqueId] = item;
    }

    // Count removed items before the anchor in the original queue.
    const anchor = drop ? dropPosition(queue.default, drop.uniqueId, drop.edge) : player.index;
    let removed = 0;
    const rest = queue.default.filter((id, i) => {
        if (!moved.has(id)) return true;
        if (i < anchor) removed++;
        return false;
    });
    let at = anchor - removed;
    if (destination === 'top') at = 0;
    if (destination === 'bottom') at = rest.length;
    if (destination === 'next') {
        // Keep any pinned songs above the Up Next block.
        const first = queue.priority[0];
        const block = first === undefined ? -1 : rest.indexOf(first);
        at = block === -1 ? at + 1 : block;
    }
    const next = [...rest.slice(0, at), ...ids, ...rest.slice(at)];
    recalculatePlayerIndex(state, next);
    queue.default = next;
    regroupUpNext(state, currentId, ids, drop?.pinAboveUpNext);
}

function recalculatePlayerIndex(state: PlayerState, queue: string[]) {
    const currentTrack = state.getCurrentSong();

    if (!currentTrack) {
        return;
    }

    const newDefaultIdx = queue.findIndex((id) => id === currentTrack._uniqueId);
    if (newDefaultIdx === -1) {
        return;
    }

    if (state.player.shuffle !== PlayerShuffle.NONE && state.queue.shuffled.length > 0) {
        const shuffledIdx = state.queue.shuffled.indexOf(newDefaultIdx);
        if (shuffledIdx !== -1) {
            state.player.index = shuffledIdx;
        }
        return;
    }

    state.player.index = Math.max(0, newDefaultIdx);
}

function toQueueSong(item: Song): QueueSong {
    return {
        ...item,
        _uniqueId: nanoid(),
    };
}
