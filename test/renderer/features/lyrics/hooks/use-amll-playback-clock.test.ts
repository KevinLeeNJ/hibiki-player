// @vitest-environment jsdom
import type { LyricPlayerBase } from '@applemusic-like-lyrics/core';
import type { LyricPlayerRef } from '@applemusic-like-lyrics/react';
import type { RefObject } from 'react';

import { LayoutReason } from '@applemusic-like-lyrics/core';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { toAmllLyrics } from '/@/renderer/features/lyrics/api/to-amll-lyrics';
import { createWaapiStepper } from '/@/renderer/features/lyrics/hooks/amll-waapi-stepper';
import { useAmllPlaybackClock } from '/@/renderer/features/lyrics/hooks/use-amll-playback-clock';
import {
    clearNativePlaybackClock,
    resumeNativePlaybackClock,
    seekNativePlaybackClock,
    updateNativePlaybackClock,
} from '/@/renderer/features/player/audio-player/native-playback-clock';
import { AudioSnapshot } from '/@/shared/backend/audio';
import { PlayerStatus } from '/@/shared/types/types';

const storeMock = vi.hoisted(() => {
    const statusListeners = new Set<(payload: { status: PlayerStatus }) => void>();
    const state = { player: { speed: 1, status: 'playing' as PlayerStatus } };
    return {
        emitStatus: (status: PlayerStatus) => {
            state.player.status = status;
            for (const listener of statusListeners) {
                listener({ status });
            }
        },
        reset: () => {
            state.player.speed = 1;
            state.player.status = 'playing' as PlayerStatus;
            statusListeners.clear();
        },
        state,
        statusListeners,
    };
});

vi.mock('/@/renderer/store', () => {
    const usePlayerStoreBase = (selector: (s: typeof storeMock.state) => unknown) =>
        selector(storeMock.state);
    usePlayerStoreBase.getState = () => storeMock.state;
    return {
        subscribePlayerSpeed: () => () => {},
        subscribePlayerStatus: (cb: (payload: { status: PlayerStatus }) => void) => {
            storeMock.statusListeners.add(cb);
            return () => storeMock.statusListeners.delete(cb);
        },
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
    storeMock.reset();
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

    it.each([
        { clearClock: true, position: 0 },
        { clearClock: false, position: 2.5 },
    ])(
        'resets lyrics on a running track change at $position seconds',
        async ({ clearClock, position }) => {
            const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
            updateNativePlaybackClock(snapshot, 1);
            const { ref, setCurrentTime, setLyricLines } = makePlayerRef();
            const lines = toAmllLyrics({ lyrics: [{ startMs: 0, text: 'Next' }] });
            // Cached lyrics can mount before the first audio snapshot of the new track.
            renderHook(() => useAmllPlaybackClock(ref, 50, lines));
            expect(setLyricLines).toHaveBeenCalledWith(lines, 10050);
            setCurrentTime.mockClear();

            act(() => {
                if (clearClock) clearNativePlaybackClock();
                updateNativePlaybackClock({ ...snapshot, instanceId: 'next', position }, 1);
            });
            const start = position * 1000 + 50;
            expect(setCurrentTime).toHaveBeenCalledExactlyOnceWith(start, true);
            now.mockReturnValue(1500);
            await waitFor(() =>
                expect(setCurrentTime).toHaveBeenLastCalledWith(start + 500, false),
            );
        },
    );

    it('clamps small backward native samples without forcing a seek', async () => {
        const perfSpy = vi.spyOn(performance, 'now').mockReturnValue(1000);
        updateNativePlaybackClock(snapshot, 1);
        const { ref, setCurrentTime } = makePlayerRef();
        renderHook(() => useAmllPlaybackClock(ref, 0));
        await waitFor(() => expect(setCurrentTime).toHaveBeenLastCalledWith(10000, false));
        setCurrentTime.mockClear();

        perfSpy.mockReturnValue(1020);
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

    it('configures reduced overscanPx (80) when installing lyric lines', () => {
        const lines = toAmllLyrics({ lyrics: [{ startMs: 0, text: 'hello' }] });
        const { ref, setOverscanPx } = makePlayerRef();
        renderHook(() => useAmllPlaybackClock(ref, 0, lines));
        expect(setOverscanPx).toHaveBeenCalledWith(80);
    });

    it('settles paused springs and interaction via update(delta), then stops RAF at 0Hz', () => {
        const rafQueue: Array<{ cb: FrameRequestCallback; id: number }> = [];
        let nextRafId = 1;
        let now = 1000;
        vi.spyOn(performance, 'now').mockImplementation(() => now);
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            const id = nextRafId++;
            rafQueue.push({ cb, id });
            return id;
        });
        vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
            const idx = rafQueue.findIndex((entry) => entry.id === id);
            if (idx !== -1) rafQueue.splice(idx, 1);
        });

        const element = document.createElement('div');
        const update = vi.fn();
        const ref = {
            current: {
                lyricPlayer: {
                    calcLayout: vi.fn(),
                    getElement: () => element,
                    setCurrentTime: vi.fn(),
                    setLyricLines: vi.fn(),
                    setOverscanPx: vi.fn(),
                    update,
                },
            },
        } as unknown as RefObject<LyricPlayerRef | null>;

        const lines = toAmllLyrics({ lyrics: [{ startMs: 0, text: 'hello' }] });
        renderHook(() => useAmllPlaybackClock(ref, 0, lines));

        // Transition to paused -> runs settle window via update(delta) then stops RAF.
        act(() => storeMock.emitStatus(PlayerStatus.PAUSED));
        update.mockClear();

        rafQueue.shift()?.cb(now);
        now += 20;
        rafQueue.shift()?.cb(now);
        expect(update).toHaveBeenCalledWith(20);
        expect(rafQueue.length).toBe(1);

        // Advancing past PAUSED_SETTLE_MS (1500ms) stops RAF without scheduling more frames.
        now = 2600;
        rafQueue.shift()?.cb(now);
        expect(rafQueue.length).toBe(0);

        // User scroll/pointer interaction while paused re-arms the settle window, then stops again.
        update.mockClear();
        element.dispatchEvent(new Event('pointerdown'));
        expect(rafQueue.length).toBe(1);
        rafQueue.shift()?.cb(now);
        now += 1600;
        rafQueue.shift()?.cb(now);
        expect(update).toHaveBeenCalled();
        expect(rafQueue.length).toBe(0);
    });

    it('caps high-refresh-rate RAF ticks (e.g. 180Hz) to ~60 FPS while passing full elapsed delta', () => {
        const rafQueue: Array<{ cb: FrameRequestCallback; id: number }> = [];
        let nextRafId = 1;
        let now = 1000;
        vi.spyOn(performance, 'now').mockImplementation(() => now);
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            const id = nextRafId++;
            rafQueue.push({ cb, id });
            return id;
        });
        vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
            const idx = rafQueue.findIndex((entry) => entry.id === id);
            if (idx !== -1) rafQueue.splice(idx, 1);
        });

        updateNativePlaybackClock(snapshot, 1);
        const { ref, setCurrentTime } = makePlayerRef();
        const update = ref.current!.lyricPlayer!.update as ReturnType<typeof vi.fn>;

        renderHook(() => useAmllPlaybackClock(ref, 0));
        setCurrentTime.mockClear();
        update.mockClear();

        // Simulate 180Hz ticks (~5.56ms apart) over 100ms (~18 frames).
        const stepMs = 1000 / 180;
        for (let i = 0; i < 18; i += 1) {
            now += stepMs;
            const current = rafQueue.shift();
            current?.cb(now);
        }

        // First tick runs immediately, then only every >=13.5ms (~6-7 times total, not 18).
        expect(setCurrentTime.mock.calls.length).toBeGreaterThanOrEqual(5);
        expect(setCurrentTime.mock.calls.length).toBeLessThanOrEqual(7);
        expect(update.mock.calls.length).toBe(setCurrentTime.mock.calls.length);
        // Subsequent updates after skipped 5.56ms frames receive full ~16.67ms delta.
        const secondDelta = update.mock.calls[1][0] as number;
        expect(secondDelta).toBeGreaterThanOrEqual(13.5);
    });

    it('stepper pauses running WAAPI animations, advances by delta * speed, retires at endTime, and clears on demand', () => {
        const makeMockAnim = () => {
            const mockAnim = {
                currentTime: 100,
                effect: {
                    getComputedTiming: () => ({ activeDuration: 150, delay: 50, endTime: 200 }),
                },
                id: 'fade-word-0',
                pause: vi.fn(() => {
                    mockAnim.playState = 'paused';
                }),
                playState: 'running' as AnimationPlayState,
            };
            return mockAnim;
        };
        const rawAnim = makeMockAnim();
        const anim = rawAnim as unknown as Animation;
        const player = {
            getElement: () => ({ getAnimations: () => [anim] }),
        } as unknown as LyricPlayerBase;

        const stepper = createWaapiStepper();
        // Captures and pauses running animation, advances by 20ms * 1.5x = +30ms -> 130ms
        stepper.sync(player, 20, 1.5, true);
        expect(anim.pause).toHaveBeenCalledTimes(1);
        expect(anim.currentTime).toBe(130);

        // Advances again up to endTime (200ms) and clamps, then retires from tracking
        stepper.sync(player, 100, 1.5, true);
        expect(anim.currentTime).toBe(200);

        // Further sync should not touch retired animation
        anim.currentTime = 42;
        stepper.sync(player, 20, 1, true);
        expect(anim.currentTime).toBe(42);

        // Re-running and clearing forgets tracked animation
        rawAnim.playState = 'running';
        stepper.sync(player, 0, 1, false);
        expect(anim.playState).toBe('paused');
        stepper.clear();
        anim.currentTime = 10;
        stepper.sync(player, 20, 1, true);
        expect(anim.currentTime).toBe(10);
    });

    it('captures all animations to prevent high-Hz repaints, steps UI/reverse transitions while paused, and preserves them across clearPlayback', () => {
        const makeAnim = (
            overrides: Record<string, unknown> & { currentTime?: number; id: string },
        ) => {
            const mockAnim: Record<string, unknown> = {
                currentTime: 50,
                effect: {
                    getComputedTiming: () => ({ activeDuration: 500, delay: 0, endTime: 500 }),
                },
                finish: vi.fn(() => {
                    mockAnim.playState = 'finished';
                }),
                pause: vi.fn(() => {
                    mockAnim.playState = 'paused';
                }),
                playbackRate: 1,
                playState: 'running' as AnimationPlayState,
                ...overrides,
            };
            return mockAnim;
        };

        const cssTransition = makeAnim({
            currentTime: 460,
            id: '',
            transitionProperty: '--bright-mask-alpha',
        });
        const cssAnimation = makeAnim({
            animationName: 'pulse',
            currentTime: 100,
            id: '',
        });
        const reverseFloat = makeAnim({
            currentTime: 30,
            id: 'float-word',
            playbackRate: -1,
        });
        const forwardFade = makeAnim({ id: 'fade-word-hello-0' });
        const forwardFloat = makeAnim({ id: 'float-word', playbackRate: 1 });
        const forwardEmphasize = makeAnim({ id: 'emphasize-word-a-0' });

        const animations = [
            cssTransition,
            cssAnimation,
            reverseFloat,
            forwardFade,
            forwardFloat,
            forwardEmphasize,
        ] as unknown as Animation[];
        const player = {
            getElement: () => ({ getAnimations: () => animations }),
        } as unknown as LyricPlayerBase;

        const stepper = createWaapiStepper();

        // While paused (isPlaying = false): captures & pauses ALL animations (0Hz native),
        // steps UI transitions forward and reverse float backward, and leaves playback animations frozen.
        stepper.sync(player, 20, 1.5, false);

        expect(cssTransition.pause).toHaveBeenCalledTimes(1);
        expect(cssTransition.currentTime).toBe(480);
        expect(cssAnimation.pause).toHaveBeenCalledTimes(1);
        expect(cssAnimation.currentTime).toBe(120);
        expect(reverseFloat.pause).toHaveBeenCalledTimes(1);
        expect(reverseFloat.currentTime).toBe(10);

        expect(forwardFade.pause).toHaveBeenCalledTimes(1);
        expect(forwardFade.currentTime).toBe(50);
        expect(forwardFloat.pause).toHaveBeenCalledTimes(1);
        expect(forwardFloat.currentTime).toBe(50);
        expect(forwardEmphasize.pause).toHaveBeenCalledTimes(1);
        expect(forwardEmphasize.currentTime).toBe(50);

        // clearPlayback() drops forward playback animations while keeping UI/settle animations alive.
        stepper.clearPlayback();
        stepper.sync(player, 20, 1.5, true);

        // Forward animations were dropped by clearPlayback (and are still paused), so they do not step.
        expect(forwardFade.currentTime).toBe(50);
        expect(forwardFloat.currentTime).toBe(50);
        expect(forwardEmphasize.currentTime).toBe(50);

        // UI transition reached endTime (500) and reverse float reached 0; both called finish() and retired.
        expect(cssTransition.currentTime).toBe(500);
        expect(cssTransition.finish).toHaveBeenCalledTimes(1);
        expect(cssAnimation.currentTime).toBe(140);
        expect(reverseFloat.currentTime).toBe(0);
        expect(reverseFloat.finish).toHaveBeenCalledTimes(1);

        // clear() drops remaining UI animations too.
        stepper.clear();
        stepper.sync(player, 20, 1, true);
        expect(cssAnimation.currentTime).toBe(140);
    });

    it('captures CSS transitions at 60Hz across seek, completes them during stall/resync, and freezes Windows word stepping until transport resumes', () => {
        vi.useFakeTimers();
        const prevPlatform = Object.getOwnPropertyDescriptor(navigator, 'platform');
        Object.defineProperty(navigator, 'platform', { configurable: true, value: 'Win32' });
        const rafQueue: Array<{ cb: FrameRequestCallback; id: number }> = [];
        let nextRafId = 1;
        let now = 1000;
        vi.spyOn(performance, 'now').mockImplementation(() => now);
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            const id = nextRafId++;
            rafQueue.push({ cb, id });
            return id;
        });
        vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
            const idx = rafQueue.findIndex((entry) => entry.id === id);
            if (idx !== -1) rafQueue.splice(idx, 1);
        });
        const hiddenSpy = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);

        try {
            const rawFadeAnim = {
                currentTime: 0,
                effect: {
                    getComputedTiming: () => ({ activeDuration: 500, delay: 0, endTime: 500 }),
                },
                id: 'fade-word-0',
                pause: vi.fn(() => {
                    rawFadeAnim.playState = 'paused';
                }),
                playbackRate: 1,
                playState: 'running' as AnimationPlayState,
            };
            const rawTransition = {
                currentTime: 0,
                effect: {
                    getComputedTiming: () => ({ activeDuration: 30, delay: 0, endTime: 30 }),
                },
                finish: vi.fn(() => {
                    rawTransition.playState = 'finished';
                }),
                id: '',
                pause: vi.fn(() => {
                    rawTransition.playState = 'paused';
                }),
                playbackRate: 1,
                playState: 'running' as AnimationPlayState,
                transitionProperty: '--bright-mask-alpha',
            };
            const element = {
                addEventListener: vi.fn(),
                getAnimations: () => [
                    rawFadeAnim as unknown as Animation,
                    rawTransition as unknown as Animation,
                ],
            };
            const setCurrentTime = vi.fn();
            const ref = {
                current: {
                    lyricPlayer: {
                        calcLayout: vi.fn(),
                        getElement: () => element,
                        setCurrentTime,
                        setLyricLines: vi.fn(),
                        setOverscanPx: vi.fn(),
                        update: vi.fn(),
                    },
                },
            } as unknown as RefObject<LyricPlayerRef | null>;

            updateNativePlaybackClock(snapshot, 1);
            const { unmount } = renderHook(() => useAmllPlaybackClock(ref, 0));

            // Initial RAF captures & pauses both animations at 60Hz.
            rafQueue.shift()?.cb(now);
            expect(rawFadeAnim.playState).toBe('paused');
            expect(rawTransition.pause).toHaveBeenCalledTimes(1);
            expect(rawTransition.playState).toBe('paused');

            // Seek clears playback word tracking, but preserves UI transition tracking across the seek + resync.
            rawFadeAnim.currentTime = 10;
            rawFadeAnim.playState = 'running';
            rawTransition.currentTime = 0;
            rawTransition.playState = 'running';
            act(() => seekNativePlaybackClock(4, 1));
            expect(setCurrentTime).toHaveBeenLastCalledWith(4000, true);
            expect(rawFadeAnim.playState).toBe('paused');
            expect(rawTransition.playState).toBe('paused');

            // First frame after seek sets anchor (delta = 0).
            now += 20;
            vi.advanceTimersByTime(14);
            rafQueue.shift()?.cb(now);
            expect(rawFadeAnim.currentTime).toBe(10);
            expect(rawTransition.currentTime).toBe(0);

            // Second frame during seek stall: word animation stays frozen while CSS transition advances by 20ms.
            now += 20;
            vi.advanceTimersByTime(14);
            rafQueue.shift()?.cb(now);
            expect(rawFadeAnim.currentTime).toBe(10);
            expect(rawTransition.currentTime).toBe(20);

            // Native transport resumes -> resync calls clearPlayback(), preserving rawTransition (still at 20ms).
            // Next frame sets anchor (delta = 0) and recaptures resumed word animation.
            act(() => updateNativePlaybackClock({ ...snapshot, position: 4.1 }, 1));
            rawFadeAnim.playState = 'running';
            now += 20;
            vi.advanceTimersByTime(14);
            rafQueue.shift()?.cb(now);
            expect(rawFadeAnim.playState).toBe('paused');
            expect(rawFadeAnim.currentTime).toBe(10);
            expect(rawTransition.currentTime).toBe(20);

            // Following frame advances both word animation (+20ms -> 30ms) and CSS transition (20ms -> 30ms endTime, finish()).
            now += 20;
            vi.advanceTimersByTime(14);
            rafQueue.shift()?.cb(now);
            expect(rawFadeAnim.currentTime).toBe(30);
            expect(rawTransition.currentTime).toBe(30);
            expect(rawTransition.finish).toHaveBeenCalledTimes(1);
            expect(rawTransition.playState).toBe('finished');

            unmount();
        } finally {
            hiddenSpy.mockRestore();
            vi.useRealTimers();
            if (prevPlatform) {
                Object.defineProperty(navigator, 'platform', prevPlatform);
            } else {
                delete (navigator as { platform?: string }).platform;
            }
        }
    });

    it('uses 14ms timer pacing on Windows, advances paused WAAPI on RAF, clears on seek, and cancels timers on hidden/unmount', () => {
        vi.useFakeTimers();
        const prevPlatform = Object.getOwnPropertyDescriptor(navigator, 'platform');
        Object.defineProperty(navigator, 'platform', { configurable: true, value: 'Win32' });
        const rafQueue: Array<{ cb: FrameRequestCallback; id: number }> = [];
        let nextRafId = 1;
        let now = 1000;
        vi.spyOn(performance, 'now').mockImplementation(() => now);
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            const id = nextRafId++;
            rafQueue.push({ cb, id });
            return id;
        });
        vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
            const idx = rafQueue.findIndex((entry) => entry.id === id);
            if (idx !== -1) rafQueue.splice(idx, 1);
        });
        const hiddenSpy = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);

        try {
            const rawAnim = {
                currentTime: 0,
                effect: {
                    getComputedTiming: () => ({ activeDuration: 500, delay: 0, endTime: 500 }),
                },
                id: 'fade-word-0',
                pause: vi.fn(() => {
                    rawAnim.playState = 'paused';
                }),
                playState: 'running' as AnimationPlayState,
            };
            const anim = rawAnim as unknown as Animation;
            const element = {
                addEventListener: vi.fn(),
                getAnimations: () => [anim],
            };
            const setCurrentTime = vi.fn();
            const update = vi.fn();
            const ref = {
                current: {
                    lyricPlayer: {
                        calcLayout: vi.fn(),
                        getElement: () => element,
                        setCurrentTime,
                        setLyricLines: vi.fn(),
                        setOverscanPx: vi.fn(),
                        update,
                    },
                },
            } as unknown as RefObject<LyricPlayerRef | null>;

            updateNativePlaybackClock(snapshot, 1);
            const { unmount } = renderHook(() => useAmllPlaybackClock(ref, 0));

            // First RAF fires immediately; it pauses WAAPI and schedules a 14ms pacing timeout (not an immediate RAF).
            expect(rafQueue.length).toBe(1);
            rafQueue.shift()?.cb(now);
            expect(anim.pause).toHaveBeenCalledTimes(1);
            expect(rafQueue.length).toBe(0);

            // Advancing 14ms timer schedules next RAF; next tick advances animation time by delta (20ms).
            now += 20;
            vi.advanceTimersByTime(14);
            expect(rafQueue.length).toBe(1);
            rafQueue.shift()?.cb(now);
            expect(anim.currentTime).toBe(20);
            expect(rafQueue.length).toBe(0);

            // Seek clears tracked animations before setCurrentTime(seek) and immediately captures new running ones.
            rawAnim.currentTime = 5;
            rawAnim.playState = 'running';
            act(() => seekNativePlaybackClock(4, 1));
            expect(setCurrentTime).toHaveBeenLastCalledWith(4000, true);
            expect(anim.playState).toBe('paused');

            // Hiding document while a 14ms pacing timer is pending cancels it cleanly.
            vi.advanceTimersByTime(14);
            rafQueue.shift()?.cb((now += 20));
            hiddenSpy.mockReturnValue(true);
            act(() => {
                document.dispatchEvent(new Event('visibilitychange'));
            });
            vi.advanceTimersByTime(50);
            expect(rafQueue.length).toBe(0);

            unmount();
        } finally {
            vi.useRealTimers();
            if (prevPlatform) {
                Object.defineProperty(navigator, 'platform', prevPlatform);
            } else {
                delete (navigator as { platform?: string }).platform;
            }
        }
    });

    it('defers initial setLyricLines by 2 animation frames when mounted with clientHeight and ResizeObserver, then installs upgrades immediately', () => {
        const prevRo = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class MockResizeObserver {
            disconnect = vi.fn();
            observe = vi.fn();
            unobserve = vi.fn();
        };
        const rafQueue: Array<{ cb: FrameRequestCallback; id: number }> = [];
        let nextRafId = 1;
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            const id = nextRafId++;
            rafQueue.push({ cb, id });
            return id;
        });
        vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
            const idx = rafQueue.findIndex((entry) => entry.id === id);
            if (idx !== -1) rafQueue.splice(idx, 1);
        });

        try {
            updateNativePlaybackClock({ ...snapshot, paused: true }, 1);
            const setLyricLines = vi.fn();
            const calcLayout = vi.fn();
            const element = {
                addEventListener: vi.fn(),
                clientHeight: 680,
                getAnimations: () => [],
            };
            const ref = {
                current: {
                    lyricPlayer: {
                        calcLayout,
                        getElement: () => element,
                        setCurrentTime: vi.fn(),
                        setLyricLines,
                        setOverscanPx: vi.fn(),
                        update: vi.fn(),
                    },
                },
            } as unknown as RefObject<LyricPlayerRef | null>;

            const initialLines = toAmllLyrics({ lyrics: [{ startMs: 0, text: 'Initial' }] });
            const upgradedLines = toAmllLyrics({ lyrics: [{ startMs: 0, text: 'Upgraded' }] });

            const { rerender } = renderHook(({ lines }) => useAmllPlaybackClock(ref, 0, lines), {
                initialProps: { lines: initialLines },
            });

            const drainFrame = (t: number) => {
                for (const item of rafQueue.splice(0)) {
                    item.cb(t);
                }
            };

            // Synchronous mount defers for 2 RAF frames so ResizeObserver can populate AMLL size.
            expect(setLyricLines).not.toHaveBeenCalled();
            expect(rafQueue.length).toBeGreaterThanOrEqual(1);
            drainFrame(16);
            expect(setLyricLines).not.toHaveBeenCalled();
            expect(rafQueue.length).toBeGreaterThanOrEqual(1);
            drainFrame(32);
            expect(setLyricLines).toHaveBeenCalledExactlyOnceWith(initialLines, 10000);
            expect(calcLayout).toHaveBeenCalledExactlyOnceWith(LayoutReason.ContinuousScroll);
            // Interaction listeners attached only once despite 2 deferred RAFs.
            expect(element.addEventListener).toHaveBeenCalledTimes(3);

            // Subsequent lyric upgrade installs synchronously without waiting 2 frames.
            setLyricLines.mockClear();
            rerender({ lines: upgradedLines });
            expect(setLyricLines).toHaveBeenCalledExactlyOnceWith(upgradedLines, 10000);
        } finally {
            (globalThis as { ResizeObserver?: unknown }).ResizeObserver = prevRo;
        }
    });

    it('resumes immediately with clamped delta after paused window blur/hide, focus/show, and Play', () => {
        const rafQueue: Array<{ cb: FrameRequestCallback; id: number }> = [];
        let nextRafId = 1;
        let now = 1000;
        vi.spyOn(performance, 'now').mockImplementation(() => now);
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            const id = nextRafId++;
            rafQueue.push({ cb, id });
            return id;
        });
        vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
            const idx = rafQueue.findIndex((entry) => entry.id === id);
            if (idx !== -1) rafQueue.splice(idx, 1);
        });
        const hiddenSpy = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);

        updateNativePlaybackClock({ ...snapshot, paused: true, position: 10 }, 1);
        storeMock.emitStatus(PlayerStatus.PAUSED);

        const { ref, setCurrentTime } = makePlayerRef();
        const update = ref.current!.lyricPlayer!.update as ReturnType<typeof vi.fn>;
        renderHook(() => useAmllPlaybackClock(ref, 0));

        // Switch away (hidden/blurred) -> stops RAF cleanly.
        hiddenSpy.mockReturnValue(true);
        act(() => {
            document.dispatchEvent(new Event('visibilitychange'));
        });
        expect(rafQueue.length).toBe(0);

        // Return to window (visible + focused) while still paused -> warms RAF and snaps time.
        hiddenSpy.mockReturnValue(false);
        setCurrentTime.mockClear();
        act(() => {
            document.dispatchEvent(new Event('visibilitychange'));
            window.dispatchEvent(new Event('focus'));
        });
        expect(setCurrentTime).toHaveBeenCalledWith(10000, true);
        expect(rafQueue.length).toBe(1);

        // Click Play: unfreezes clock and pushes immediately even before next RAF runs.
        setCurrentTime.mockClear();
        update.mockClear();
        act(() => {
            resumeNativePlaybackClock();
            storeMock.emitStatus(PlayerStatus.PLAYING);
        });
        expect(setCurrentTime).toHaveBeenCalledWith(10000, true);
        expect(rafQueue.length).toBe(1);

        // First RAF sets anchor (delta 0); long background stall before next RAF clamps delta to 100ms.
        rafQueue.shift()?.cb(now);
        now += 2500;
        rafQueue.shift()?.cb(now);
        expect(update).toHaveBeenLastCalledWith(100);
        expect(setCurrentTime).toHaveBeenLastCalledWith(12500, false);

        hiddenSpy.mockRestore();
    });
});
