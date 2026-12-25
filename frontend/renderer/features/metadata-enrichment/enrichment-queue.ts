export const DEFAULT_ENRICHMENT_CONCURRENCY = 4;
export const DEFAULT_ENRICHMENT_TIMEOUT_MS = 6500;

export interface EnrichmentQueueConfig {
    maxConcurrency?: number;
    timeoutMs?: number;
}

export interface EnrichmentTaskOptions {
    signal?: AbortSignal;
    timeoutMs?: number;
}

interface QueueEntry {
    generation: number;
    onQueuedAbort?: () => void;
    resolve: (value: unknown) => void;
    signal?: AbortSignal;
    task: () => Promise<unknown>;
    timeoutMs: number;
}

let activeCount = 0;
let maxConcurrency = DEFAULT_ENRICHMENT_CONCURRENCY;
let defaultTimeoutMs = DEFAULT_ENRICHMENT_TIMEOUT_MS;
let queueGeneration = 0;
const pendingQueue: QueueEntry[] = [];

export function enqueueEnrichment<T>(
    task: () => Promise<null | T>,
    options?: EnrichmentTaskOptions,
): Promise<null | T> {
    const signal = options?.signal;
    if (signal?.aborted) return Promise.resolve(null);
    const generation = queueGeneration;
    return new Promise<null | T>((resolve) => {
        const entry: QueueEntry = {
            generation,
            resolve: (value) => resolve((value ?? null) as null | T),
            signal,
            task,
            timeoutMs: options?.timeoutMs ?? defaultTimeoutMs,
        };
        if (signal) {
            const onQueuedAbort = () => {
                const idx = pendingQueue.indexOf(entry);
                if (idx === -1) return;
                pendingQueue.splice(idx, 1);
                entry.resolve(null);
            };
            entry.onQueuedAbort = onQueuedAbort;
            signal.addEventListener('abort', onQueuedAbort, { once: true });
        }
        pendingQueue.push(entry);
        drainQueue();
    });
}

export function resetEnrichmentQueueForTest(config?: EnrichmentQueueConfig): void {
    queueGeneration += 1;
    activeCount = 0;
    maxConcurrency = Math.max(1, config?.maxConcurrency ?? DEFAULT_ENRICHMENT_CONCURRENCY);
    defaultTimeoutMs = config?.timeoutMs ?? DEFAULT_ENRICHMENT_TIMEOUT_MS;
    for (const entry of pendingQueue.splice(0)) {
        if (entry.signal && entry.onQueuedAbort) {
            entry.signal.removeEventListener('abort', entry.onQueuedAbort);
        }
        entry.resolve(null);
    }
}

function drainQueue(): void {
    while (activeCount < maxConcurrency && pendingQueue.length > 0) {
        const entry = pendingQueue.shift();
        if (!entry) break;
        if (entry.signal && entry.onQueuedAbort) {
            entry.signal.removeEventListener('abort', entry.onQueuedAbort);
            entry.onQueuedAbort = undefined;
        }
        if (entry.generation !== queueGeneration || entry.signal?.aborted) {
            entry.resolve(null);
            continue;
        }
        runEntry(entry);
    }
}

function runEntry(entry: QueueEntry): void {
    activeCount += 1;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (value: unknown) => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        entry.signal?.removeEventListener('abort', onAbort);
        entry.resolve(value);
        if (entry.generation === queueGeneration) {
            activeCount = Math.max(0, activeCount - 1);
            drainQueue();
        }
    };
    const onAbort = () => finish(null);
    entry.signal?.addEventListener('abort', onAbort, { once: true });
    if (entry.timeoutMs > 0 && Number.isFinite(entry.timeoutMs)) {
        timer = setTimeout(() => finish(null), entry.timeoutMs);
    }
    try {
        Promise.resolve(entry.task()).then(
            (result) => finish(result ?? null),
            () => finish(null),
        );
    } catch {
        finish(null);
    }
}
