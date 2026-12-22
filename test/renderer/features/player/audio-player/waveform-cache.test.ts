import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
    buildWaveformCacheKey,
    getLiveWaveform,
    publishLiveWaveform,
    registerWaveformInstance,
    resetWaveformCacheForTests,
    resolveWaveformCacheKey,
    subscribeLiveWaveform,
} from '/@/renderer/features/player/audio-player/waveform-cache';

describe('waveform-cache', () => {
    beforeEach(() => {
        resetWaveformCacheForTests();
    });

    it('maps UUID instance IDs to cache keys and notifies subscribers', () => {
        const key = buildWaveformCacheKey('srv-1', 'song-42');
        const uuid = '550e8400-e29b-41d4-a716-446655440000';
        registerWaveformInstance(uuid, key);
        expect(resolveWaveformCacheKey(uuid)).toBe(key);

        const received: number[][] = [];
        const unsubscribe = subscribeLiveWaveform(key, (peaks) => received.push(peaks));

        const partial = [10, 20, 30];
        const complete = [40, 50, 60];
        publishLiveWaveform(key, partial, false);
        expect(getLiveWaveform(key)).toEqual(partial);

        publishLiveWaveform(key, complete, true);
        expect(getLiveWaveform(key)).toEqual(complete);

        // Partial update must not overwrite a complete cached waveform.
        publishLiveWaveform(key, [1, 2, 3], false);
        expect(getLiveWaveform(key)).toEqual(complete);
        expect(received).toEqual([partial, complete]);

        unsubscribe();
        publishLiveWaveform(key, [9, 9, 9], true);
        expect(received).toHaveLength(2);
    });

    it('evicts oldest entries once bounded limits are exceeded', () => {
        for (let i = 0; i < 20; i++) {
            registerWaveformInstance(`inst-${i}`, `srv:${i}`);
        }
        expect(resolveWaveformCacheKey('inst-0')).toBeUndefined();
        expect(resolveWaveformCacheKey('inst-19')).toBe('srv:19');

        const listener = vi.fn();
        subscribeLiveWaveform('srv:0', listener)();
        for (let i = 0; i < 12; i++) {
            publishLiveWaveform(`srv:${i}`, [i], true);
        }
        expect(getLiveWaveform('srv:0')).toBeNull();
        expect(getLiveWaveform('srv:11')).toEqual([11]);
    });
});
