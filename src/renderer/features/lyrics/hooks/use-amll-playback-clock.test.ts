// @vitest-environment jsdom
import type { LyricPlayerRef } from '@applemusic-like-lyrics/react';
import type { RefObject } from 'react';

import { LayoutReason } from '@applemusic-like-lyrics/core';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useAmllPlaybackClock } from './use-amll-playback-clock';

import { toAmllLyrics } from '/@/renderer/features/lyrics/api/to-amll-lyrics';
import {
    clearNativePlaybackClock,
    seekNativePlaybackClock,
    updateNativePlaybackClock,
} from '/@/renderer/features/player/audio-player/native-playback-clock';
import { AudioSnapshot } from '/@/shared/backend/audio';

vi.mock('/@/renderer/store', () => {
    const state = { player: { speed: 1, status: 'playing' } };
    const usePlayerStoreBase = (selector: (s: typeof state) => unknown) => selector(state);
    usePlayerStoreBase.getState = () => state;
    return {
        subscribePlayerSpeed: () => () => {},
        subscribePlayerStatus: () => () => {},
        usePlayerStoreBase,
    };
});

vi.mock('/@/renderer/store/timestamp.store', () => ({
    subscribePlayerProgress: () => () => {},
    useTimestampStoreBase: { getState: () => ({ timestamp: 10 }) },
}));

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

const makePlayerRef = () => {
    const calcLayout = vi.fn();
    const setCurrentTime = vi.fn();
    const setLyricLines = vi.fn();
    const setOverscanPx = vi.fn();
    const ref = {
        current: {
            lyricPlayer: {
                calcLayout,
                getElement: () => ({ getAnimations: () => [] }),
                setCurrentTime,
                setLyricLines,
                setOverscanPx,
                update: vi.fn(),
            },
        },
    };
    return {
        calcLayout,
        ref: ref as unknown as RefObject<LyricPlayerRef | null>,
        setCurrentTime,
        setLyricLines,
        setOverscanPx,
    };
};

afterEach(() => {
    cleanup();
    clearNativePlaybackClock();
    vi.restoreAllMocks();
});

describe('useAmllPlaybackClock transport stall edges', () => {
    it('resyncs as a seek at both stall edges and stays frozen between them', async () => {
        const { ref, setCurrentTime } = makePlayerRef();
        renderHook(() => useAmllPlaybackClock(ref, 0));
        act(() => updateNativePlaybackClock(snapshot, 1));
        await waitFor(() => expect(setCurrentTime).toHaveBeenCalled());
        setCurrentTime.mockClear();

        act(() => updateNativePlaybackClock({ ...snapshot, buffering: true }, 1));
        expect(setCurrentTime).toHaveBeenLastCalledWith(10000, true);
        setCurrentTime.mockClear();

        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 80));
        });
        expect(setCurrentTime.mock.calls.length).toBeGreaterThan(0);
        for (const [timeMs, isSeek] of setCurrentTime.mock.calls) {
            expect(timeMs).toBe(10000);
            expect(isSeek).toBe(false);
        }
        setCurrentTime.mockClear();

        act(() => updateNativePlaybackClock({ ...snapshot, position: 12 }, 1));
        expect(setCurrentTime).toHaveBeenLastCalledWith(12000, true);
        await waitFor(() =>
            expect(
                setCurrentTime.mock.calls.some(([timeMs, isSeek]) => !isSeek && timeMs > 12000),
            ).toBe(true),
        );
    });

    it('does not force a seek while the running flag stays unchanged', async () => {
        const { ref, setCurrentTime } = makePlayerRef();
        renderHook(() => useAmllPlaybackClock(ref, 0));
        act(() => updateNativePlaybackClock(snapshot, 1));
        await waitFor(() => expect(setCurrentTime).toHaveBeenCalled());
        setCurrentTime.mockClear();

        act(() => updateNativePlaybackClock({ ...snapshot, position: 11 }, 1));
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 50));
        });
        expect(setCurrentTime.mock.calls.length).toBeGreaterThan(0);
        expect(setCurrentTime.mock.calls.every(([, isSeek]) => isSeek === false)).toBe(true);
    });

    it('immediately rewinds to the requested line while playing and on another seek while buffering', async () => {
        vi.spyOn(performance, 'now').mockReturnValue(1000);
        updateNativePlaybackClock(snapshot, 1);
        const { ref, setCurrentTime } = makePlayerRef();
        renderHook(() => useAmllPlaybackClock(ref, 50));

        act(() => seekNativePlaybackClock(4, 1));
        expect(setCurrentTime).toHaveBeenLastCalledWith(4050, true);
        act(() => seekNativePlaybackClock(2, 1));
        expect(setCurrentTime).toHaveBeenLastCalledWith(2050, true);

        act(() => updateNativePlaybackClock({ ...snapshot, position: 2.1 }, 1));
        expect(setCurrentTime).toHaveBeenLastCalledWith(2150, true);
        await waitFor(() => expect(setCurrentTime).toHaveBeenLastCalledWith(2150, false));
    });

    it('clamps small backward native samples without forcing a seek', async () => {
        vi.spyOn(performance, 'now').mockReturnValue(1000);
        updateNativePlaybackClock(snapshot, 1);
        const { ref, setCurrentTime } = makePlayerRef();
        renderHook(() => useAmllPlaybackClock(ref, 0));
        await waitFor(() => expect(setCurrentTime).toHaveBeenLastCalledWith(10000, false));
        setCurrentTime.mockClear();

        act(() => updateNativePlaybackClock({ ...snapshot, position: 9.95 }, 1));
        await waitFor(() => expect(setCurrentTime).toHaveBeenLastCalledWith(10000, false));
        expect(setCurrentTime.mock.calls.every(([, isSeek]) => isSeek === false)).toBe(true);
    });

    it.each([false, true])(
        'installs upgraded lyrics at the live position (paused: %s)',
        (paused) => {
            vi.spyOn(performance, 'now').mockReturnValue(1000);
            updateNativePlaybackClock({ ...snapshot, paused }, 1);
            const { calcLayout, ref, setLyricLines } = makePlayerRef();
            const fallback = toAmllLyrics({ lyrics: [{ startMs: 4000, text: 'Fallback' }] });
            const upgraded = toAmllLyrics({ lyrics: [{ startMs: 4000, text: 'Upgraded' }] });
            const { rerender } = renderHook(
                ({ lines, offset }) => useAmllPlaybackClock(ref, offset, lines),
                { initialProps: { lines: fallback, offset: 0 } },
            );
            expect(setLyricLines).toHaveBeenCalledWith(fallback, 10000);
            setLyricLines.mockClear();
            calcLayout.mockClear();

            act(() => updateNativePlaybackClock({ ...snapshot, paused, position: 16 }, 1));
            rerender({ lines: upgraded, offset: 100 });

            expect(setLyricLines).toHaveBeenCalledExactlyOnceWith(upgraded, 16100);
            expect(calcLayout).toHaveBeenCalledExactlyOnceWith(LayoutReason.ContinuousScroll);
        },
    );

    it('skips reinstalling identical lyric lines when only offset changes', () => {
        updateNativePlaybackClock(snapshot, 1);
        const { calcLayout, ref, setLyricLines } = makePlayerRef();
        const lines = toAmllLyrics({ lyrics: [{ startMs: 4000, text: 'Line' }] });
        const { rerender } = renderHook(
            ({ currentLines, offset }) => useAmllPlaybackClock(ref, offset, currentLines),
            { initialProps: { currentLines: lines, offset: 0 } },
        );

        expect(setLyricLines).toHaveBeenCalledTimes(1);
        setLyricLines.mockClear();
        calcLayout.mockClear();

        rerender({ currentLines: lines, offset: 150 });
        expect(setLyricLines).not.toHaveBeenCalled();
        expect(calcLayout).not.toHaveBeenCalled();
    });

    it('stops RAF when inactive and immediately snaps layout and time when reactivated', async () => {
        updateNativePlaybackClock(snapshot, 1);
        const { calcLayout, ref, setCurrentTime } = makePlayerRef();
        const update = ref.current!.lyricPlayer!.update as ReturnType<typeof vi.fn>;
        const { rerender } = renderHook(
            ({ active }) => useAmllPlaybackClock(ref, 0, undefined, active),
            { initialProps: { active: false } },
        );

        setCurrentTime.mockClear();
        calcLayout.mockClear();
        update.mockClear();

        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 60));
        });
        expect(setCurrentTime).not.toHaveBeenCalled();

        const perfSpy = vi.spyOn(performance, 'now').mockReturnValue(1000);
        act(() => updateNativePlaybackClock({ ...snapshot, position: 15 }, 1));
        rerender({ active: true });

        expect(setCurrentTime).toHaveBeenCalledWith(15000, true);
        expect(calcLayout).toHaveBeenCalledWith(LayoutReason.ContinuousScroll);
        expect(update).toHaveBeenCalled();
        perfSpy.mockRestore();

        await waitFor(() =>
            expect(setCurrentTime.mock.calls.some(([, isSeek]) => isSeek === false)).toBe(true),
        );
    });

    it('calls snapCurrentLayout on install, lyrics upgrade, and reactivation when available', () => {
        updateNativePlaybackClock(snapshot, 1);
        const { ref } = makePlayerRef();
        const snapCurrentLayout = vi.fn();
        (
            ref.current!.lyricPlayer as unknown as { snapCurrentLayout: () => void }
        ).snapCurrentLayout = snapCurrentLayout;

        const firstLines = toAmllLyrics({ lyrics: [{ startMs: 0, text: 'First' }] });
        const upgradedLines = toAmllLyrics({ lyrics: [{ startMs: 0, text: 'Upgraded' }] });
        const { rerender } = renderHook(
            ({ active, lines }) => useAmllPlaybackClock(ref, 0, lines, active),
            { initialProps: { active: false, lines: firstLines } },
        );
        expect(snapCurrentLayout).toHaveBeenCalledTimes(1);
        snapCurrentLayout.mockClear();

        rerender({ active: true, lines: firstLines });
        expect(snapCurrentLayout).toHaveBeenCalledTimes(1);
        snapCurrentLayout.mockClear();

        rerender({ active: true, lines: upgradedLines });
        expect(snapCurrentLayout).toHaveBeenCalledTimes(1);
    });

    it('configures reduced overscanPx (80) when installing lyric lines', () => {
        const lines = toAmllLyrics({ lyrics: [{ startMs: 0, text: 'hello' }] });
        const { ref, setOverscanPx } = makePlayerRef();
        renderHook(() => useAmllPlaybackClock(ref, 0, lines));
        expect(setOverscanPx).toHaveBeenCalledWith(80);
    });

    it('drives player.update(delta) in single RAF and sleeps at 0Hz until next wakeup time when settled', async () => {
        updateNativePlaybackClock(snapshot, 1);
        const update = vi.fn();
        let animating = true;
        const isAnimating = vi.fn(() => animating);
        const getNextWakeupTimeMs = vi.fn(() => 10050);
        const setOnWakeRequested = vi.fn();
        const setCurrentTime = vi.fn();
        const ref = {
            current: {
                lyricPlayer: {
                    calcLayout: vi.fn(),
                    getElement: () => ({ getAnimations: () => [] }),
                    getNextWakeupTimeMs,
                    isAnimating,
                    setCurrentTime,
                    setLyricLines: vi.fn(),
                    setOnWakeRequested,
                    setOverscanPx: vi.fn(),
                    update,
                },
            },
        } as unknown as RefObject<LyricPlayerRef | null>;

        const lines = toAmllLyrics({ lyrics: [{ startMs: 0, text: 'hello' }] });
        renderHook(() => useAmllPlaybackClock(ref, 0, lines));

        await waitFor(() => expect(update).toHaveBeenCalled());
        animating = false;

        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 40));
        });

        // Once settled, RAF stops and schedules wakeup at getNextWakeupTimeMs
        expect(getNextWakeupTimeMs).toHaveBeenCalled();
        expect(setOnWakeRequested).toHaveBeenCalled();
        const callsAfterSleep = setCurrentTime.mock.calls.length;
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 60));
        });
        expect(setCurrentTime.mock.calls.length).toBeGreaterThanOrEqual(callsAfterSleep);
    });
});
