import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    DEFAULT_ENRICHMENT_CONCURRENCY,
    enqueueEnrichment,
    resetEnrichmentQueueForTest,
} from '/@/renderer/features/metadata-enrichment/enrichment-queue';

function createDeferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, reject, resolve };
}

describe('enrichment-queue', () => {
    beforeEach(() => {
        resetEnrichmentQueueForTest();
    });

    afterEach(() => {
        resetEnrichmentQueueForTest();
        vi.useRealTimers();
    });

    it('caps concurrency at DEFAULT_ENRICHMENT_CONCURRENCY (4) and drains FIFO', async () => {
        let active = 0;
        let maxActive = 0;
        const started: number[] = [];
        const deferreds = Array.from({ length: 7 }, () => createDeferred<null | string>());

        const tasks = deferreds.map((deferred, index) =>
            enqueueEnrichment(async () => {
                active += 1;
                maxActive = Math.max(maxActive, active);
                started.push(index);
                try {
                    return await deferred.promise;
                } finally {
                    active -= 1;
                }
            }),
        );

        expect(DEFAULT_ENRICHMENT_CONCURRENCY).toBe(4);
        expect(started).toEqual([0, 1, 2, 3]);
        expect(maxActive).toBe(4);

        deferreds[0].resolve('r0');
        await Promise.resolve();
        expect(await tasks[0]).toBe('r0');
        expect(started).toEqual([0, 1, 2, 3, 4]);

        deferreds[1].resolve('r1');
        deferreds[2].resolve('r2');
        deferreds[3].resolve('r3');
        deferreds[4].resolve('r4');
        deferreds[5].resolve('r5');
        deferreds[6].resolve('r6');

        expect(await Promise.all(tasks)).toEqual(['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6']);
        expect(started).toEqual([0, 1, 2, 3, 4, 5, 6]);
        expect(maxActive).toBe(4);
    });

    it('returns null on timeout and releases the slot for queued items', async () => {
        vi.useFakeTimers();
        resetEnrichmentQueueForTest({ maxConcurrency: 1, timeoutMs: 100 });

        const hung = createDeferred<null | string>();
        const secondStarted = vi.fn();

        const firstPromise = enqueueEnrichment(() => hung.promise);
        const secondPromise = enqueueEnrichment(async () => {
            secondStarted();
            return 'ok';
        });

        expect(secondStarted).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(100);
        expect(await firstPromise).toBeNull();
        expect(secondStarted).toHaveBeenCalledTimes(1);
        expect(await secondPromise).toBe('ok');

        // Late settlement must not affect queue state or throw.
        hung.resolve('late');
        await Promise.resolve();
    });

    it('removes queued entries immediately when aborted so they never consume a slot', async () => {
        resetEnrichmentQueueForTest({ maxConcurrency: 1 });

        const firstDeferred = createDeferred<null | string>();
        const abortedQueuedTask = vi.fn(async () => 'should-not-run');
        const thirdTask = vi.fn(async () => 'third');

        const controller = new AbortController();
        const firstPromise = enqueueEnrichment(() => firstDeferred.promise);
        const secondPromise = enqueueEnrichment(abortedQueuedTask, { signal: controller.signal });
        const thirdPromise = enqueueEnrichment(thirdTask);

        controller.abort();
        expect(await secondPromise).toBeNull();
        expect(abortedQueuedTask).not.toHaveBeenCalled();

        firstDeferred.resolve('first');
        expect(await firstPromise).toBe('first');
        expect(await thirdPromise).toBe('third');
        expect(thirdTask).toHaveBeenCalledTimes(1);
        expect(abortedQueuedTask).not.toHaveBeenCalled();
    });

    it('returns null immediately when an in-flight task is aborted and frees the slot', async () => {
        resetEnrichmentQueueForTest({ maxConcurrency: 1 });

        const firstDeferred = createDeferred<null | string>();
        const controller = new AbortController();
        const secondTask = vi.fn(async () => 'next');

        const firstPromise = enqueueEnrichment(() => firstDeferred.promise, {
            signal: controller.signal,
        });
        const secondPromise = enqueueEnrichment(secondTask);

        expect(secondTask).not.toHaveBeenCalled();

        controller.abort();
        expect(await firstPromise).toBeNull();
        expect(await secondPromise).toBe('next');
        expect(secondTask).toHaveBeenCalledTimes(1);

        firstDeferred.reject(new Error('late rejection'));
        await Promise.resolve();
    });

    it('handles pre-aborted signals and task rejections gracefully', async () => {
        const controller = new AbortController();
        controller.abort();
        const neverCalled = vi.fn(async () => 'nope');

        expect(await enqueueEnrichment(neverCalled, { signal: controller.signal })).toBeNull();
        expect(neverCalled).not.toHaveBeenCalled();

        expect(
            await enqueueEnrichment(async () => {
                throw new Error('boom');
            }),
        ).toBeNull();
        expect(
            await enqueueEnrichment(() => {
                throw new Error('sync boom');
            }),
        ).toBeNull();
    });
});
