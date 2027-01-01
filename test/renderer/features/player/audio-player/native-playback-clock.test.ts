import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    clearNativePlaybackClock,
    freezeNativePlaybackClock,
    nativePlaybackRunning,
    nativePlaybackTimeMs,
    resumeNativePlaybackClock,
    seekNativePlaybackClock,
    setNativePlaybackSpeed,
    subscribeNativePlaybackRunning,
    updateNativePlaybackClock,
} from '/@/renderer/features/player/audio-player/native-playback-clock';
import { AudioSnapshot } from '/@/shared/backend/audio';

const snapshot: AudioSnapshot = {
    buffering: false,
    duration: 30,
    ended: false,
    error: null,
    instanceId: 'track',
    outputLatencyMs: 10,
    paused: false,
    position: 10,
    queueRevision: 1,
    sampleRate: 48000,
    underruns: 0,
};

afterEach(() => {
    clearNativePlaybackClock();
    vi.restoreAllMocks();
});

describe('native audio clock projection', () => {
    it('interpolates by media rate, caps extrapolation at 6s, and clamps to duration', () => {
        const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
        updateNativePlaybackClock(snapshot, 2);
        now.mockReturnValue(1100);
        expect(nativePlaybackTimeMs()).toBe(10200);
        now.mockReturnValue(9000);
        expect(nativePlaybackTimeMs()).toBe(22000);
        now.mockReturnValue(15000);
        updateNativePlaybackClock({ ...snapshot, duration: 25, position: 20 }, 2);
        now.mockReturnValue(20000);
        expect(nativePlaybackTimeMs()).toBe(25000);
    });

    it('rebases the anchor immediately when playback speed changes', () => {
        const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
        updateNativePlaybackClock(snapshot, 1);
        now.mockReturnValue(3000);
        expect(nativePlaybackTimeMs()).toBe(12000);
        setNativePlaybackSpeed(2);
        now.mockReturnValue(4000);
        expect(nativePlaybackTimeMs()).toBe(14000);
    });

    it('freezes on pause, buffering and completion', () => {
        const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
        for (const state of [{ paused: true }, { buffering: true }, { ended: true }]) {
            updateNativePlaybackClock({ ...snapshot, ...state }, 0.5);
            now.mockReturnValue(2000);
            expect(nativePlaybackTimeMs()).toBe(10000);
        }
    });

    it('rebases the visible position immediately when paused and clears on seek or unmount', () => {
        const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
        updateNativePlaybackClock(snapshot, 1);
        now.mockReturnValue(1100);
        freezeNativePlaybackClock();
        now.mockReturnValue(1400);
        expect(nativePlaybackTimeMs()).toBe(10100);
        clearNativePlaybackClock();
        expect(nativePlaybackTimeMs()).toBeUndefined();
    });
});

describe('native transport running signal', () => {
    it('reports running without a native session so non-native clocks stay in charge', () => {
        expect(nativePlaybackRunning()).toBe(true);
    });

    it('notifies subscribers only when the running flag flips', () => {
        const listener = vi.fn();
        const unsubscribe = subscribeNativePlaybackRunning(listener);

        updateNativePlaybackClock(snapshot, 1);
        expect(listener).not.toHaveBeenCalled();

        updateNativePlaybackClock({ ...snapshot, buffering: true }, 1);
        expect(listener).toHaveBeenCalledTimes(1);
        expect(nativePlaybackRunning()).toBe(false);

        updateNativePlaybackClock({ ...snapshot, buffering: true, position: 11 }, 1);
        expect(listener).toHaveBeenCalledTimes(1);

        updateNativePlaybackClock(snapshot, 1);
        expect(listener).toHaveBeenCalledTimes(2);
        expect(nativePlaybackRunning()).toBe(true);

        unsubscribe();
        updateNativePlaybackClock({ ...snapshot, paused: true }, 1);
        expect(listener).toHaveBeenCalledTimes(2);
    });

    it('publishes the running edge on freeze and clear', () => {
        const listener = vi.fn();
        const unsubscribe = subscribeNativePlaybackRunning(listener);
        updateNativePlaybackClock(snapshot, 1);

        freezeNativePlaybackClock();
        expect(nativePlaybackRunning()).toBe(false);
        expect(listener).toHaveBeenCalledTimes(1);

        clearNativePlaybackClock();
        expect(nativePlaybackRunning()).toBe(true);
        expect(listener).toHaveBeenCalledTimes(2);
        unsubscribe();
    });

    it('resumes immediately from user pause but stays frozen when stalled or seeking', () => {
        const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
        const listener = vi.fn();
        const unsubscribe = subscribeNativePlaybackRunning(listener);

        updateNativePlaybackClock({ ...snapshot, paused: true, position: 10 }, 1);
        expect(nativePlaybackRunning()).toBe(false);

        now.mockReturnValue(2000);
        resumeNativePlaybackClock();
        expect(nativePlaybackRunning()).toBe(true);
        expect(listener).toHaveBeenCalledTimes(2);
        now.mockReturnValue(2250);
        expect(nativePlaybackTimeMs()).toBe(10250);

        updateNativePlaybackClock({ ...snapshot, buffering: true, position: 11 }, 1);
        resumeNativePlaybackClock();
        expect(nativePlaybackRunning()).toBe(false);

        seekNativePlaybackClock(5, 1);
        resumeNativePlaybackClock();
        expect(nativePlaybackRunning()).toBe(false);

        unsubscribe();
    });
});
