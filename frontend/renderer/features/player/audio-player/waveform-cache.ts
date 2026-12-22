interface LiveWaveformEntry {
    complete: boolean;
    peaks: number[];
}

type WaveformListener = (peaks: number[]) => void;

const MAX_INSTANCE_KEYS = 16;
const MAX_LIVE_ENTRIES = 8;

const instanceToCacheKey = new Map<string, string>();
const liveWaveforms = new Map<string, LiveWaveformEntry>();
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
    return liveWaveforms.get(cacheKey)?.peaks ?? null;
}

export function publishLiveWaveform(cacheKey: string, peaks: number[], complete: boolean): void {
    const existing = liveWaveforms.get(cacheKey);
    if (existing?.complete && !complete) {
        return;
    }
    if (liveWaveforms.has(cacheKey)) {
        liveWaveforms.delete(cacheKey);
    }
    liveWaveforms.set(cacheKey, { complete, peaks });
    while (liveWaveforms.size > MAX_LIVE_ENTRIES) {
        const oldest = liveWaveforms.keys().next().value;
        if (oldest === undefined) break;
        liveWaveforms.delete(oldest);
    }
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
    if (instanceToCacheKey.has(instanceId)) {
        instanceToCacheKey.delete(instanceId);
    }
    instanceToCacheKey.set(instanceId, cacheKey);
    while (instanceToCacheKey.size > MAX_INSTANCE_KEYS) {
        const oldest = instanceToCacheKey.keys().next().value;
        if (oldest === undefined) break;
        instanceToCacheKey.delete(oldest);
    }
}

export function resetWaveformCacheForTests(): void {
    instanceToCacheKey.clear();
    liveWaveforms.clear();
    listeners.clear();
}

export function resolveWaveformCacheKey(instanceId: string): string | undefined {
    return instanceToCacheKey.get(instanceId);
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
