import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
    getLiveWaveform,
    publishLiveWaveform,
    resetWaveformCacheForTests,
} from '/@/renderer/features/player/audio-player/waveform-cache';
import {
    requestWaveformPreview,
    restoreWaveform,
} from '/@/renderer/features/player/audio-player/waveform-request';

const get = vi.hoisted(() => vi.fn());
vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({ hostBridge: { waveform: { get } } }),
}));
vi.mock('/@/renderer/utils/logger', () => ({ logger: { warn: vi.fn() } }));

describe('waveform preview selection', () => {
    beforeEach(() => {
        get.mockReset();
        resetWaveformCacheForTests();
    });

    it('shares the database read between playback, lyrics and the canvas', async () => {
        const peaks = Array(256).fill(123);
        get.mockResolvedValue(peaks);
        const requested = requestWaveformPreview('a');
        await Promise.all([restoreWaveform('a'), restoreWaveform('a')]);
        expect(await requested).toBe(false);
        expect(getLiveWaveform('a')).toBe(peaks);
        expect(await requestWaveformPreview('a')).toBe(false);
        expect(get).toHaveBeenCalledTimes(1);
    });

    it('requests analysis on missing, partial, malformed or inaccessible data', async () => {
        publishLiveWaveform('b', Array(256).fill(0), false);
        get.mockResolvedValueOnce(null)
            .mockResolvedValueOnce([1])
            .mockRejectedValueOnce(new Error('offline'));
        for (const key of ['b', 'c', 'd']) expect(await requestWaveformPreview(key)).toBe(true);
    });

    it('bounds cache latency and does not replace fresh peaks with a late result', async () => {
        vi.useFakeTimers();
        try {
            let resolve!: (value: number[]) => void;
            get.mockReturnValue(
                new Promise<number[]>((done) => {
                    resolve = done;
                }),
            );
            const request = requestWaveformPreview('e');
            await vi.advanceTimersByTimeAsync(31);
            expect(await request).toBe(true);
            const fresh = Array(256).fill(18);
            publishLiveWaveform('e', fresh, true);
            resolve(Array(256).fill(29));
            await vi.runAllTimersAsync();
            expect(getLiveWaveform('e')).toBe(fresh);
        } finally {
            vi.useRealTimers();
        }
    });
});
