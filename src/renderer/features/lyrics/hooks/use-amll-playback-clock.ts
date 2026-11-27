import type { LyricLine } from '@applemusic-like-lyrics/core';
import type { LyricPlayerRef } from '@applemusic-like-lyrics/react';

import { LayoutReason } from '@applemusic-like-lyrics/core';
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

import {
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

/**
 * Drives AMLL's imperative playback clock. The shared timestamp store updates a
 * few times per second; between updates a performance.now() anchor interpolates
 * the position (scaled by playback speed) so requestAnimationFrame can push
 * smooth setCurrentTime calls without rebuilding the React tree each frame.
 *
 * The pushed clock is monotonic while playing: AMLL treats any backward step as
 * a seek and restarts the interlude dot performance with a 500ms invisible hold,
 * so raw polling samples (whose IPC latency jitters) must never move it back.
 * Status/speed changes rebase the anchor to the current smooth estimate (not the
 * lagging polled sample) so pausing freezes the highlight at the visible position
 * instead of stepping it backward, and resuming continues from there.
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
    const bootstrapRafRef = useRef<null | number>(null);
    const lastPushedRef = useRef(0);
    const installedRef = useRef<null | { lines: LyricLine[]; player: unknown }>(null);
    const lastRateSyncPerfRef = useRef(0);
    const lastRateAppliedRef = useRef(1);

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

    // AMLL drives the per-word karaoke fill with Web Animations (`fade-word-*`)
    // that it always plays at playbackRate 1, so at 0.5x/2x the fill runs at 1x
    // while line switching follows the speed-scaled media clock. Scale those
    // animations with the media rate so word highlighting matches playback.
    const applyWordAnimationRate = useCallback(
        (rate: number) => {
            const element = playerRef.current?.lyricPlayer?.getElement();
            if (!element) {
                return;
            }
            for (const animation of element.getAnimations({ subtree: true })) {
                if (animation.id.startsWith('fade-word-') && animation.playbackRate !== rate) {
                    animation.playbackRate = rate;
                }
            }
        },
        [playerRef],
    );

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
            player.setCurrentTime(timeMs, isSeek);
            lastPushedRef.current = timeMs;
            // Line activation resets the word animations to rate 1; re-apply the
            // speed-scaled rate periodically or on seek/rate change without scanning DOM every frame.
            const rate = speedRef.current;
            const now = performance.now();
            if (
                rate !== 1 &&
                (isSeek ||
                    lastRateAppliedRef.current !== rate ||
                    now - lastRateSyncPerfRef.current >= 250)
            ) {
                applyWordAnimationRate(rate);
                lastRateAppliedRef.current = rate;
                lastRateSyncPerfRef.current = now;
            }
            return true;
        },
        [applyWordAnimationRate, interpolatedTimeMs, playerRef],
    );

    // Authoritative re-sync to the latest polled sample: mount, offset change, progress poll.
    const resetAnchor = useCallback(() => {
        anchorRef.current = {
            perfTime: performance.now(),
            timeMs: useTimestampStoreBase.getState().timestamp * 1000,
        };
    }, []);

    // Continuous rebase to the current smooth estimate. Captures the playing
    // interpolation before the status flips so the clock never steps back to the
    // lagging polled sample on pause/resume or speed change.
    const rebaseToEstimate = useCallback(() => {
        anchorRef.current = {
            perfTime: performance.now(),
            timeMs: interpolatedTimeMs() - offsetRef.current,
        };
    }, [interpolatedTimeMs]);

    const stopRaf = useCallback(() => {
        if (playRafRef.current !== null) {
            cancelAnimationFrame(playRafRef.current);
            playRafRef.current = null;
        }
        if (bootstrapRafRef.current !== null) {
            cancelAnimationFrame(bootstrapRafRef.current);
            bootstrapRafRef.current = null;
        }
    }, []);

    const startPlayRaf = useCallback(() => {
        stopRaf();
        if (!isActiveRef.current || (typeof document !== 'undefined' && document.hidden)) {
            return;
        }
        const tick = () => {
            if (
                !isActiveRef.current ||
                statusRef.current !== PlayerStatus.PLAYING ||
                (typeof document !== 'undefined' && document.hidden)
            ) {
                stopRaf();
                return;
            }
            pushTime(false);
            playRafRef.current = requestAnimationFrame(tick);
        };
        playRafRef.current = requestAnimationFrame(tick);
    }, [pushTime, stopRaf]);

    // Push the current anchor once the player instance exists; on first mount it
    // may not be created yet, so poll briefly until it is.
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
        }
    }, [offsetMs, pushTime, pushWhenReady, resetAnchor]);

    useEffect(() => {
        statusRef.current = usePlayerStoreBase.getState().player.status;
        speedRef.current = usePlayerStoreBase.getState().player.speed;
        resetAnchor();
        if (statusRef.current === PlayerStatus.PLAYING) {
            startPlayRaf();
        } else {
            pushWhenReady();
        }

        const unsubscribe = subscribePlayerStatus(({ status }) => {
            rebaseToEstimate();
            statusRef.current = status;
            if (status === PlayerStatus.PLAYING) {
                startPlayRaf();
            } else {
                stopRaf();
                pushWhenReady();
            }
        });

        // Rate change rebases at the current estimate so the clock stays continuous;
        // only subsequent interpolation uses the new speed. Word animations are
        // scaled immediately (including resetting to 1) to track the media rate.
        const unsubscribeSpeed = subscribePlayerSpeed(({ speed }) => {
            rebaseToEstimate();
            speedRef.current = speed;
            applyWordAnimationRate(speed);
        });

        const handleVisibilityChange = () => {
            if (document.hidden || !isActiveRef.current) {
                stopRaf();
                return;
            }
            resetAnchor();
            pushTime(true);
            if (statusRef.current === PlayerStatus.PLAYING) {
                startPlayRaf();
            }
        };
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', handleVisibilityChange);
        }

        return () => {
            if (typeof document !== 'undefined') {
                document.removeEventListener('visibilitychange', handleVisibilityChange);
            }
            unsubscribe();
            unsubscribeSpeed();
            stopRaf();
        };
    }, [
        applyWordAnimationRate,
        pushTime,
        pushWhenReady,
        rebaseToEstimate,
        resetAnchor,
        startPlayRaf,
        stopRaf,
    ]);

    useEffect(() => {
        const unsubscribe = subscribePlayerProgress(({ timestamp }) => {
            if (nativePlaybackTimeMs() !== undefined) {
                resetAnchor();
                return;
            }
            const sampleMs = timestamp * 1000 + offsetRef.current;
            const isSeek = sampleMs - interpolatedTimeMs() < -SEEK_BACKWARD_TOLERANCE_MS;
            resetAnchor();
            if (statusRef.current !== PlayerStatus.PLAYING || isSeek) {
                pushTime(true);
            }
            // While playing the RAF loop pushes the re-anchored estimate on the
            // next frame. Forward jumps ride AMLL's own seek tolerance; backward
            // jitter is clamped in pushTime so it never restarts the interlude
            // dot performance, which AMLL rebuilds on any detected seek.
        });
        return unsubscribe;
    }, [interpolatedTimeMs, pushTime, resetAnchor]);

    // Transport stalls (seek into unbuffered data, underrun) freeze the polled position, so
    // progress events stop arriving while AMLL's word fill has its own animation clock.
    // Re-sync at both stall edges and every explicit seek, including seeks while frozen.
    useEffect(() => subscribeNativePlaybackResync(() => pushTime(true)), [pushTime]);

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
                player.calcLayout(LayoutReason.ContinuousScroll);
                player.update();
            }
            if (statusRef.current === PlayerStatus.PLAYING) {
                startPlayRaf();
            }
        }
    }, [isActive, playerRef, pushTime, resetAnchor, startPlayRaf, stopRaf]);

    // The React wrapper rebuilds from its last currentTime prop. The live clock
    // is imperative, so load new lines directly at the current playback position.
    useLayoutEffect(() => {
        if (!lines) return;
        let frame = 0;
        let attempts = 0;
        const install = () => {
            const player = playerRef.current?.lyricPlayer;
            if (!player) {
                if (++attempts <= BOOTSTRAP_MAX_FRAMES) frame = requestAnimationFrame(install);
                return;
            }
            if (installedRef.current?.player === player && installedRef.current.lines === lines) {
                return;
            }
            installedRef.current = { lines, player };
            const timeMs = Math.round(interpolatedTimeMs());
            player.setLyricLines(lines, timeMs);
            // Place rebuilt line groups before paint instead of springing in from their defaults.
            player.calcLayout(LayoutReason.ContinuousScroll);
            player.update();
            lastPushedRef.current = timeMs;
            if (speedRef.current !== 1) applyWordAnimationRate(speedRef.current);
        };
        install();
        return () => cancelAnimationFrame(frame);
    }, [applyWordAnimationRate, interpolatedTimeMs, lines, playerRef]);
};
