import type { QueueData, QueueSong } from '/@/shared/types/domain-types';
import type { PersistStorage, StorageValue } from 'zustand/middleware';

import { delMany, getMany, setMany } from 'idb-keyval';

import { restoreTimestamp, useTimestampStoreBase } from '/@/renderer/store/timestamp.store';
import { logger } from '/@/renderer/utils/logger';

type Playback = { player?: unknown; queue?: QueueData };
type Snapshot = StorageValue<Playback> & { name: string };

const TIMESTAMP_KEY = 'player-timestamp';
const queueKey = (name: string) => name + '-queue';

export function cleanQueueForPersistence(queue: QueueData): QueueData {
    const defaultIds = queue.default || [];
    const songs = queue.songs || {};
    const songKeys = Object.keys(songs);

    if (songKeys.length === defaultIds.length) {
        let allPresent = true;
        for (const id of defaultIds) {
            if (!Object.prototype.hasOwnProperty.call(songs, id)) {
                allPresent = false;
                break;
            }
        }
        if (allPresent) {
            return queue;
        }
    }

    const allQueueIds = new Set(defaultIds);
    const cleanedSongs: Record<string, QueueSong> = {};

    for (const id of songKeys) {
        if (allQueueIds.has(id)) {
            cleanedSongs[id] = songs[id];
        }
    }

    return {
        ...queue,
        songs: cleanedSongs,
    };
}

// Keep the existing keys for upgrades, but read and commit each snapshot atomically.
async function readPlayback(name: string) {
    const [raw, queueRaw, seconds] = await getMany([name, queueKey(name), TIMESTAMP_KEY]);
    if (!raw) return null;
    try {
        const saved: StorageValue<Playback> = JSON.parse(raw);
        // Version 3 kept its queue inside the player record.
        const queue: QueueData | undefined = queueRaw ? JSON.parse(queueRaw) : saved.state.queue;
        if (queue?.default.length && Number.isFinite(seconds)) restoreTimestamp(seconds);
        return { state: { player: saved.state.player, queue }, version: saved.version };
    } catch (error) {
        logger.warn('Failed to read saved playback', { error: String(error) });
        return null;
    }
}

let latest: null | Snapshot = null;
let writtenQueue: null | QueueData | undefined = null;
let cancelIdle: (() => void) | undefined;
let progressTimer: ReturnType<typeof setTimeout> | undefined;

export async function flushPlayback() {
    if (!latest || (!cancelIdle && progressTimer === undefined)) return;
    cancelScheduledWrite();
    const {
        name,
        state: { player, queue },
        version,
    } = latest;
    const timestamp = queue?.default.length ? useTimestampStoreBase.getState().timestamp : 0;
    const entries: [string, unknown][] = [
        [name, JSON.stringify({ state: { player }, version })],
        [TIMESTAMP_KEY, timestamp],
    ];
    if (queue !== writtenQueue) {
        entries.push([
            queueKey(name),
            queue ? JSON.stringify(cleanQueueForPersistence(queue)) : null,
        ]);
        writtenQueue = queue;
    }
    try {
        await setMany(entries);
    } catch (error) {
        writtenQueue = null;
        logger.warn('Failed to save playback', { error: String(error) });
    }
}

function cancelScheduledWrite() {
    cancelIdle?.();
    cancelIdle = undefined;
    clearTimeout(progressTimer);
    progressTimer = undefined;
}

function scheduleSnapshot() {
    if (cancelIdle) return;
    const flush = () => void flushPlayback();
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
        const id = window.requestIdleCallback(flush, { timeout: 1000 });
        cancelIdle = () => window.cancelIdleCallback(id);
    } else {
        const id = setTimeout(flush, 150);
        cancelIdle = () => clearTimeout(id);
    }
}

if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flushPlayback);
    window.addEventListener('beforeunload', flushPlayback);
    useTimestampStoreBase.subscribe(() => {
        if (latest?.state.queue && progressTimer === undefined) {
            progressTimer = setTimeout(flushPlayback, 5000);
        }
    });
}

export const playerStoreStorage: PersistStorage<unknown> = {
    getItem: readPlayback,
    removeItem: async (name) => {
        cancelScheduledWrite();
        latest = null;
        writtenQueue = null;
        await delMany([name, queueKey(name), TIMESTAMP_KEY]);
    },
    setItem: (name, { state, version }) => {
        if (state === null) return;
        latest = { name, state: state as Playback, version };
        scheduleSnapshot();
    },
};
