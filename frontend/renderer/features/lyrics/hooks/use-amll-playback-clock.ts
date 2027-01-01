import type { LyricLine, LyricPlayerBase } from '@applemusic-like-lyrics/core';
import type { LyricPlayerRef } from '@applemusic-like-lyrics/react';

import { LayoutReason } from '@applemusic-like-lyrics/core';
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

import { createWaapiStepper, isWindowsRenderer } from './amll-waapi-stepper';

import {
    nativePlaybackRunning,
    nativePlaybackTimeMs,
    subscribeNativePlaybackResync,
} from '/@/renderer/features/player/audio-player/native-playback-clock';
import { subscribePlayerSpeed, subscribePlayerStatus, usePlayerStoreBase } from '/@/renderer/store';
import { subscribePlayerProgress, useTimestampStoreBase } from '/@/renderer/store/timestamp.store';
import { PlayerStatus } from '/@/shared/types/types';

// Backward deviation below this is polling jitter and gets clamped away;
// anything larger is a real backward seek and must re-sync AMLL explicitly.
const SEEK_BACKWARD_TOLERANCE_MS = 100;
const BOOTSTRAP_MAX_FRAMES = 120;
const AMLL_OVERSCAN_PX = 80;
const MIN_FRAME_INTERVAL_MS = 13.5;
const MAX_FRAME_DELTA_MS = 100;
const PAUSED_SETTLE_MS = 1500;
const WINDOWS_FRAME_PACING_MS = 14;
const INITIAL_RESIZE_WAIT_FRAMES = 2;

const canDriveRaf = (isActive: boolean): boolean =>
    isActive && (typeof document === 'undefined' || !document.hidden);

const applyWordAnimationRate = (player: LyricPlayerBase | undefined, rate: number): void => {
    const element = player?.getElement?.();
    if (!element || typeof element.getAnimations !== 'function') {
        return;
    }
    for (const animation of element.getAnimations({ subtree: true })) {
        if (animation.id.startsWith('fade-word-') && animation.playbackRate !== rate) {
            animation.playbackRate = rate;
        }
    }
};

const syncPlayerLayout = (player: LyricPlayerBase): void => {
    player.calcLayout(LayoutReason.ContinuousScroll);
    player.update(0);
};

/**
 * Drives AMLL's imperative playback clock using only public `LyricPlayerBase` APIs.
 * Interpolates between progress polls via a `performance.now()` anchor (or reads the
 * native playback clock directly), caps updates at ~60 FPS, and stops RAF when hidden,
 * inactive, or after paused spring animations settle.
 */
export const useAmllPlaybackClock = (
    playerRef: React.RefObject<LyricPlayerRef | null>,
    offsetMs: number,
    lines?: LyricLine[],
    isActive = true,
) => {
    const offsetRef = useRef(offsetMs);
    const statusRef = useRef<PlayerStatus>(PlayerStatus.STOPPED);
    const speedRef = useRef(1);
    const isActiveRef = useRef(isActive);
    const wasActiveRef = useRef(isActive);
    const anchorRef = useRef({ perfTime: 0, timeMs: 0 });
    const playRafRef = useRef<null | number>(null);
    const frameDelayTimerRef = useRef<null | ReturnType<typeof setTimeout>>(null);
    const bootstrapRafRef = useRef<null | number>(null);
    const pausedSettleUntilRef = useRef(0);
    const waapiStepperRef = useRef(createWaapiStepper());
    const lastPushedRef = useRef(0);
    const installedRef = useRef<null | { lines: LyricLine[]; player: LyricPlayerBase }>(null);
    const lastRateSyncPerfRef = useRef(0);
    const lastRateAppliedRef = useRef(1);
    const lastTickPerfRef = useRef(0);

    const interpolatedTimeMs = useCallback(() => {
        const native = nativePlaybackTimeMs();
        if (native !== undefined) {
            return native + offsetRef.current;
        }
        const anchor = anchorRef.current;
        const elapsed =
            statusRef.current === PlayerStatus.PLAYING
                ? (performance.now() - anchor.perfTime) * speedRef.current
                : 0;
        return anchor.timeMs + elapsed + offsetRef.current;
    }, []);

    const pushTime = useCallback(
        (isSeek: boolean): boolean => {
            const player = playerRef.current?.lyricPlayer;
            if (!player) {
                return false;
            }
            let timeMs = Math.round(interpolatedTimeMs());
            if (
                !isSeek &&
                statusRef.current === PlayerStatus.PLAYING &&
                timeMs < lastPushedRef.current
            ) {
                timeMs = lastPushedRef.current;
            }
            const windows = isWindowsRenderer();
            if (windows && isSeek) {
                waapiStepperRef.current.clearPlayback();
            }
            player.setCurrentTime(timeMs, isSeek);
            if (windows && isSeek) {
                waapiStepperRef.current.sync(player, 0, speedRef.current, false);
            }
            lastPushedRef.current = timeMs;
            if (isSeek) {
                lastTickPerfRef.current = 0;
            }
            const rate = speedRef.current;
            const now = performance.now();
            if (
                rate !== 1 &&
                (isSeek ||
                    lastRateAppliedRef.current !== rate ||
                    now - lastRateSyncPerfRef.current >= 250)
            ) {
                applyWordAnimationRate(player, rate);
                lastRateAppliedRef.current = rate;
                lastRateSyncPerfRef.current = now;
            }
            return true;
        },
        [interpolatedTimeMs, playerRef],
    );

    const resetAnchor = useCallback(() => {
        anchorRef.current = {
            perfTime: performance.now(),
            timeMs: useTimestampStoreBase.getState().timestamp * 1000,
        };
    }, []);

    const rebaseToEstimate = useCallback(() => {
        anchorRef.current = {
            perfTime: performance.now(),
            timeMs: interpolatedTimeMs() - offsetRef.current,
        };
    }, [interpolatedTimeMs]);

    const stopRaf = useCallback(() => {
        if (frameDelayTimerRef.current !== null) {
            clearTimeout(frameDelayTimerRef.current);
            frameDelayTimerRef.current = null;
        }
        if (playRafRef.current !== null) {
            cancelAnimationFrame(playRafRef.current);
            playRafRef.current = null;
        }
        if (bootstrapRafRef.current !== null) {
            cancelAnimationFrame(bootstrapRafRef.current);
            bootstrapRafRef.current = null;
        }
        lastTickPerfRef.current = 0;
    }, []);

    const startPlayRaf = useCallback(() => {
        stopRaf();
        if (!canDriveRaf(isActiveRef.current)) {
            return;
        }
        lastTickPerfRef.current = 0;
        const scheduleNextTick = () => {
            if (isWindowsRenderer()) {
                frameDelayTimerRef.current = setTimeout(() => {
                    frameDelayTimerRef.current = null;
                    if (!canDriveRaf(isActiveRef.current)) {
                        stopRaf();
                        return;
                    }
                    playRafRef.current = requestAnimationFrame(tick);
                }, WINDOWS_FRAME_PACING_MS);
            } else {
                playRafRef.current = requestAnimationFrame(tick);
            }
        };
        const tick = (now: number) => {
            playRafRef.current = null;
            if (!canDriveRaf(isActiveRef.current)) {
                stopRaf();
                return;
            }
            if (
                lastTickPerfRef.current > 0 &&
                now - lastTickPerfRef.current < MIN_FRAME_INTERVAL_MS
            ) {
                scheduleNextTick();
                return;
            }
            const delta =
                lastTickPerfRef.current > 0
                    ? Math.min(MAX_FRAME_DELTA_MS, Math.max(0, now - lastTickPerfRef.current))
                    : 0;
            lastTickPerfRef.current = now;

            const isPlaying = statusRef.current === PlayerStatus.PLAYING;
            if (isPlaying) {
                pushTime(false);
            }
            const player = playerRef.current?.lyricPlayer;
            if (isWindowsRenderer()) {
                waapiStepperRef.current.sync(
                    player,
                    delta,
                    speedRef.current,
                    isPlaying && nativePlaybackRunning(),
                );
            }
            player?.update(delta);

            if (!isPlaying && now >= pausedSettleUntilRef.current) {
                lastTickPerfRef.current = 0;
                return;
            }
            scheduleNextTick();
        };
        playRafRef.current = requestAnimationFrame(tick);
    }, [playerRef, pushTime, stopRaf]);

    const armPausedSettle = useCallback(() => {
        pausedSettleUntilRef.current = performance.now() + PAUSED_SETTLE_MS;
        if (
            canDriveRaf(isActiveRef.current) &&
            playRafRef.current === null &&
            frameDelayTimerRef.current === null
        ) {
            startPlayRaf();
        }
    }, [startPlayRaf]);

    const pushWhenReady = useCallback(() => {
        if (pushTime(true)) {
            return;
        }
        let frames = 0;
        const poll = () => {
            if (pushTime(true) || frames >= BOOTSTRAP_MAX_FRAMES) {
                bootstrapRafRef.current = null;
                return;
            }
            frames += 1;
            bootstrapRafRef.current = requestAnimationFrame(poll);
        };
        bootstrapRafRef.current = requestAnimationFrame(poll);
    }, [pushTime]);

    useLayoutEffect(() => {
        offsetRef.current = offsetMs;
        resetAnchor();
        if (statusRef.current === PlayerStatus.PLAYING) {
            pushTime(true);
        } else {
            pushWhenReady();
            armPausedSettle();
        }
    }, [armPausedSettle, offsetMs, pushTime, pushWhenReady, resetAnchor]);

    useEffect(() => {
        statusRef.current = usePlayerStoreBase.getState().player.status;
        speedRef.current = usePlayerStoreBase.getState().player.speed;
        resetAnchor();
        if (statusRef.current === PlayerStatus.PLAYING) {
            startPlayRaf();
        } else {
            pushWhenReady();
        }

        const unsubscribeStatus = subscribePlayerStatus(({ status }) => {
            rebaseToEstimate();
            statusRef.current = status;
            if (status === PlayerStatus.PLAYING) {
                if (canDriveRaf(isActiveRef.current)) {
                    pushTime(true);
                }
                startPlayRaf();
            } else {
                pushWhenReady();
                armPausedSettle();
            }
        });

        const unsubscribeSpeed = subscribePlayerSpeed(({ speed }) => {
            rebaseToEstimate();
            speedRef.current = speed;
            applyWordAnimationRate(playerRef.current?.lyricPlayer, speed);
        });

        const resyncAfterResume = (forceSeek: boolean) => {
            if (!canDriveRaf(isActiveRef.current)) {
                stopRaf();
                return;
            }
            const rafActive = playRafRef.current !== null || frameDelayTimerRef.current !== null;
            const rafStalled =
                lastTickPerfRef.current > 0 &&
                performance.now() - lastTickPerfRef.current >= MAX_FRAME_DELTA_MS;
            if (
                !forceSeek &&
                statusRef.current === PlayerStatus.PLAYING &&
                rafActive &&
                !rafStalled
            ) {
                return;
            }
            resetAnchor();
            pushTime(true);
            if (statusRef.current === PlayerStatus.PLAYING) {
                startPlayRaf();
            } else {
                armPausedSettle();
            }
        };
        const handleVisibilityChange = () => resyncAfterResume(true);
        const handleWindowFocus = () => resyncAfterResume(false);
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', handleVisibilityChange);
        }
        if (typeof window !== 'undefined') {
            window.addEventListener('focus', handleWindowFocus);
            window.addEventListener('pageshow', handleWindowFocus);
        }

        const stepper = waapiStepperRef.current;
        return () => {
            if (typeof document !== 'undefined') {
                document.removeEventListener('visibilitychange', handleVisibilityChange);
            }
            if (typeof window !== 'undefined') {
                window.removeEventListener('focus', handleWindowFocus);
                window.removeEventListener('pageshow', handleWindowFocus);
            }
            unsubscribeStatus();
            unsubscribeSpeed();
            stopRaf();
            stepper.clear();
        };
    }, [
        armPausedSettle,
        playerRef,
        pushTime,
        pushWhenReady,
        rebaseToEstimate,
        resetAnchor,
        startPlayRaf,
        stopRaf,
    ]);

    useEffect(() => {
        return subscribePlayerProgress(({ timestamp }) => {
            if (nativePlaybackTimeMs() !== undefined) {
                resetAnchor();
                return;
            }
            const sampleMs = timestamp * 1000 + offsetRef.current;
            const isSeek = sampleMs - interpolatedTimeMs() < -SEEK_BACKWARD_TOLERANCE_MS;
            resetAnchor();
            if (statusRef.current !== PlayerStatus.PLAYING || isSeek) {
                pushTime(true);
                if (statusRef.current !== PlayerStatus.PLAYING) {
                    armPausedSettle();
                }
            }
        });
    }, [armPausedSettle, interpolatedTimeMs, pushTime, resetAnchor]);

    useEffect(() => {
        return subscribeNativePlaybackResync(() => {
            if (!canDriveRaf(isActiveRef.current)) {
                return;
            }
            pushTime(true);
            if (statusRef.current !== PlayerStatus.PLAYING) {
                armPausedSettle();
            } else if (playRafRef.current === null && frameDelayTimerRef.current === null) {
                startPlayRaf();
            }
        });
    }, [armPausedSettle, pushTime, startPlayRaf]);

    useLayoutEffect(() => {
        isActiveRef.current = isActive;
        if (!isActive) {
            wasActiveRef.current = false;
            stopRaf();
            return;
        }
        if (!wasActiveRef.current) {
            wasActiveRef.current = true;
            resetAnchor();
            pushTime(true);
            const player = playerRef.current?.lyricPlayer;
            if (player) {
                syncPlayerLayout(player);
            }
            if (statusRef.current === PlayerStatus.PLAYING) {
                startPlayRaf();
            } else {
                armPausedSettle();
            }
        }
    }, [armPausedSettle, isActive, playerRef, pushTime, resetAnchor, startPlayRaf, stopRaf]);

    useLayoutEffect(() => {
        if (!lines || !isActive) return;
        let frame = 0;
        let attempts = 0;
        let resizeWaitFrames = 0;
        let listenersAttached = false;
        const interactionAbort = new AbortController();

        const install = () => {
            const player = playerRef.current?.lyricPlayer;
            if (!player) {
                if (++attempts <= BOOTSTRAP_MAX_FRAMES) frame = requestAnimationFrame(install);
                return;
            }
            const element = player.getElement?.();
            if (!listenersAttached && element && typeof element.addEventListener === 'function') {
                listenersAttached = true;
                const onInteract = () => {
                    if (statusRef.current !== PlayerStatus.PLAYING) {
                        armPausedSettle();
                    }
                };
                const { signal } = interactionAbort;
                element.addEventListener('wheel', onInteract, { passive: true, signal });
                element.addEventListener('touchstart', onInteract, { passive: true, signal });
                element.addEventListener('pointerdown', onInteract, { passive: true, signal });
            }
            if (installedRef.current?.player === player && installedRef.current.lines === lines) {
                return;
            }
            if (
                installedRef.current === null &&
                typeof ResizeObserver === 'function' &&
                (element?.clientHeight ?? 0) > 0 &&
                resizeWaitFrames < INITIAL_RESIZE_WAIT_FRAMES
            ) {
                resizeWaitFrames += 1;
                frame = requestAnimationFrame(install);
                return;
            }
            installedRef.current = { lines, player };
            waapiStepperRef.current.clear();
            const timeMs = Math.round(interpolatedTimeMs());
            player.setOverscanPx(AMLL_OVERSCAN_PX);
            player.setLyricLines(lines, timeMs);
            syncPlayerLayout(player);
            lastPushedRef.current = timeMs;
            if (speedRef.current !== 1) applyWordAnimationRate(player, speedRef.current);
        };
        install();
        return () => {
            cancelAnimationFrame(frame);
            interactionAbort.abort();
        };
    }, [armPausedSettle, interpolatedTimeMs, isActive, lines, playerRef]);
};
