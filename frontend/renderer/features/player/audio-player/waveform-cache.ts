import { BoundedCache } from '/@/shared/utils/bounded-cache';

interface LiveWaveformEntry {
    complete: boolean;
    peaks: number[];
}

type WaveformListener = (peaks: number[]) => void;

const instanceToCacheKey = new BoundedCache<string>(16);
const liveWaveforms = new BoundedCache<LiveWaveformEntry>(8);
const listeners = new Map<string, Set<WaveformListener>>();

export function buildWaveformCacheKey(
    serverId: string | undefined,
    songId: string,
    mediaVersion?: string,
): string {
    const base = `${serverId || 'local'}:${songId}`;
    return mediaVersion ? `${base}:${mediaVersion}` : base;
}

export function getLiveWaveform(cacheKey: string): null | number[] {
    return liveWaveforms.peek(cacheKey)?.peaks ?? null;
}

export function hasCompleteWaveform(key: string): boolean {
    return liveWaveforms.peek(key)?.complete === true;
}

export function publishLiveWaveform(cacheKey: string, peaks: number[], complete: boolean): void {
    const existing = liveWaveforms.peek(cacheKey);
    if (existing?.complete && !complete) {
        return;
    }
    liveWaveforms.set(cacheKey, { complete, peaks });
    const bucket = listeners.get(cacheKey);
    if (!bucket) return;
    for (const listener of [...bucket]) {
        listener(peaks);
    }
}

export function registerWaveformInstance(
    instanceId: string | undefined,
    cacheKey: string | undefined,
): void {
    if (!instanceId || !cacheKey) return;
    instanceToCacheKey.set(instanceId, cacheKey);
}

export function resetWaveformCacheForTests(): void {
    instanceToCacheKey.clear();
    liveWaveforms.clear();
    listeners.clear();
}

export function resolveWaveformCacheKey(instanceId: string): string | undefined {
    return instanceToCacheKey.peek(instanceId);
}

export function subscribeLiveWaveform(cacheKey: string, listener: WaveformListener): () => void {
    let bucket = listeners.get(cacheKey);
    if (!bucket) {
        bucket = new Set();
        listeners.set(cacheKey, bucket);
    }
    bucket.add(listener);
    return () => {
        const current = listeners.get(cacheKey);
        if (!current) return;
        current.delete(listener);
        if (current.size === 0) {
            listeners.delete(cacheKey);
        }
    };
}
