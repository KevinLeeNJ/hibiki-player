import type { AudioFeatures } from '/@/shared/backend/audio';
import type { Song } from '/@/shared/types/domain-types';

import { useCallback, useSyncExternalStore } from 'react';

import { deleteFeatures, readFeatures, writeFeatures } from './audio-feature-store';
import { buildWaveformCacheKey } from './waveform-cache';

import { getMediaVersion } from '/@/shared/lyrics/song-identity';

const MAX_LIVE_TRACKS = 16;
const BATCH_SIZE = 256;
const live = new Map<string, AudioFeatures>();
const listeners = new Map<string, Set<() => void>>();
const restoring = new Map<string, Promise<AudioFeatures | undefined>>();
let generation = 0;

export async function clearAudioFeatures(serverId?: string): Promise<void> {
    generation++;
    const prefix = serverId === undefined ? undefined : serverId + ':';
    for (const key of [...live.keys(), ...restoring.keys()]) {
        if (prefix && !key.startsWith(prefix)) continue;
        restoring.delete(key);
        live.delete(key);
        listeners.get(key)?.forEach((notify) => notify());
    }
    if (typeof indexedDB !== 'undefined') await deleteFeatures(prefix);
}

export function publishAudioFeatures(cacheKey: string, features: AudioFeatures): void {
    restoring.delete(cacheKey);
    remember(cacheKey, features);
    void writeFeatures(cacheKey, features).catch(() => {
        // Private browsing and quota limits can make this a memory-only cache.
    });
}

/** Read only the recommendation vectors. Onset envelopes stay on disk. */
export async function readSongFeatures(songs: Song[]): Promise<Map<string, AudioFeatures>> {
    const start = generation;
    const keys = new Map(songs.map((song) => [songKey(song), song.id]));
    const found = new Map<string, AudioFeatures>();
    const missing = [...keys.keys()].filter((key) => !live.has(key));
    for (let i = 0; i < missing.length; i += BATCH_SIZE) {
        const batch = missing.slice(i, i + BATCH_SIZE);
        const values = await readFeatures(batch, false).catch(() => []);
        if (start !== generation) return new Map();
        values.forEach((value, index) => {
            if (value) found.set(batch[index], value);
        });
    }
    const result = new Map<string, AudioFeatures>();
    for (const [key, id] of keys) {
        const current = live.get(key) ?? found.get(key);
        if (current) result.set(id, { ...current, onsets: [] });
    }
    return result;
}

export function restoreAudioFeatures(cacheKey: string): Promise<AudioFeatures | undefined> {
    const hit = live.get(cacheKey);
    if (hit) return Promise.resolve(hit);
    const pending = restoring.get(cacheKey);
    if (pending) return pending;
    const request = readFeatures([cacheKey], true)
        .catch(() => [])
        .then(([value]) => {
            // A newer analysis or explicit purge supersedes this read.
            if (restoring.get(cacheKey) !== request) return live.get(cacheKey);
            restoring.delete(cacheKey);
            if (value) remember(cacheKey, value);
            return value;
        });
    restoring.set(cacheKey, request);
    return request;
}

export function useSongFeatures(
    song: null | Song | undefined,
    enabled: boolean,
): AudioFeatures | undefined {
    const key = enabled && song ? songKey(song) : undefined;
    const subscribe = useCallback(
        (notify: () => void) => {
            if (!key) return () => {};
            const unsubscribe = subscribeToFeatures(key, notify);
            void restoreAudioFeatures(key);
            return unsubscribe;
        },
        [key],
    );
    return useSyncExternalStore(subscribe, () => (key ? live.get(key) : undefined));
}

// Only the background DJ can wait for a pending scan. Never start a second read.
export function waitForSongFeatures(song: Song): Promise<AudioFeatures | undefined> {
    const key = songKey(song);
    if (live.has(key)) return Promise.resolve(live.get(key));
    return new Promise((resolve) => {
        const finish = () => {
            clearTimeout(timer);
            unsubscribe();
            resolve(live.get(key));
        };
        const unsubscribe = subscribeToFeatures(key, finish);
        const timer = setTimeout(finish, 650);
    });
}

function remember(key: string, features: AudioFeatures) {
    live.delete(key);
    live.set(key, features);
    for (const candidate of live.keys()) {
        if (live.size <= MAX_LIVE_TRACKS) break;
        if (!listeners.has(candidate)) live.delete(candidate);
    }
    listeners.get(key)?.forEach((notify) => notify());
}

function songKey(song: Song) {
    return buildWaveformCacheKey(song._serverId, song.id, getMediaVersion(song));
}

function subscribeToFeatures(key: string, notify: () => void) {
    const bucket = listeners.get(key) ?? new Set<() => void>();
    bucket.add(notify);
    listeners.set(key, bucket);
    return () => {
        bucket.delete(notify);
        if (!bucket.size) listeners.delete(key);
    };
}
