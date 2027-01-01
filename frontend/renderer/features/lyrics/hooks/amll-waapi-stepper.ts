import type { LyricPlayerBase } from '@applemusic-like-lyrics/core';

import { getDesktopBridge } from '/@/renderer/platform/runtime';

export interface WaapiStepper {
    clear: () => void;
    clearPlayback: () => void;
    sync: (
        player: LyricPlayerBase | undefined,
        deltaMs: number,
        speed: number,
        isPlaying: boolean,
    ) => void;
}

/** Returns true when the renderer is running on Windows (IPC bridge or navigator platform). */
export const isWindowsRenderer = (): boolean => {
    if (
        typeof window !== 'undefined' &&
        typeof getDesktopBridge()?.utils?.isWindows === 'function'
    ) {
        return getDesktopBridge()!.utils.isWindows();
    }
    if (typeof navigator !== 'undefined' && typeof navigator.platform === 'string') {
        return /^Win/i.test(navigator.platform);
    }
    return false;
};

const isPlaybackWordAnimation = (anim: Animation): boolean => {
    if ('transitionProperty' in anim || 'animationName' in anim) {
        return false;
    }
    if ((anim.playbackRate ?? 1) <= 0 || !anim.id) {
        return false;
    }
    return (
        anim.id.startsWith('fade-word-') ||
        anim.id === 'float-word' ||
        anim.id.startsWith('emphasize-word-')
    );
};

/**
 * Captures all running Web Animations under AMLL on Windows and steps them
 * manually at the throttled clock cadence (~60Hz) instead of allowing Blink to
 * repaint at high display refresh rates (e.g., 165Hz).
 *
 * Splits forward song-time word animations (`playbackTracked`) from UI/settle
 * animations (`uiTracked`, e.g. CSS transitions and reverse `float-word`) so
 * seeks can reset word progress without orphaning active visual transitions.
 */
export const createWaapiStepper = (): WaapiStepper => {
    const playbackTracked = new Set<Animation>();
    const uiTracked = new Set<Animation>();
    const endTimeCache = new WeakMap<Animation, number>();

    const getEndTimeMs = (anim: Animation): number => {
        const cached = endTimeCache.get(anim);
        if (cached !== undefined) {
            return cached;
        }
        const timing = anim.effect?.getComputedTiming?.();
        const delay = Number(timing?.delay ?? 0);
        const endTime = Number(timing?.endTime ?? delay + Number(timing?.activeDuration ?? 0));
        endTimeCache.set(anim, endTime);
        return endTime;
    };

    const captureRunningAnimations = (player: LyricPlayerBase | undefined): void => {
        const element = player?.getElement?.();
        if (!element || typeof element.getAnimations !== 'function') {
            return;
        }
        for (const anim of element.getAnimations({ subtree: true })) {
            if (anim.playState === 'running') {
                anim.pause();
                if (isPlaybackWordAnimation(anim)) {
                    playbackTracked.add(anim);
                } else {
                    uiTracked.add(anim);
                }
            }
        }
    };

    const advancePlaybackAnimations = (deltaMs: number, speed: number): void => {
        const step = deltaMs * speed;
        if (step <= 0) {
            return;
        }
        for (const anim of playbackTracked) {
            if (anim.playState !== 'paused') {
                playbackTracked.delete(anim);
                continue;
            }
            const endTime = getEndTimeMs(anim);
            if (!Number.isFinite(endTime) || endTime <= 0) {
                playbackTracked.delete(anim);
                continue;
            }
            const next = Math.min(endTime, Number(anim.currentTime ?? 0) + step);
            anim.currentTime = next;
            if (next >= endTime) {
                playbackTracked.delete(anim);
            }
        }
    };

    const advanceUiAnimations = (deltaMs: number): void => {
        for (const anim of uiTracked) {
            if (anim.playState !== 'paused') {
                uiTracked.delete(anim);
                continue;
            }
            const rate = anim.playbackRate ?? 1;
            if (rate === 0) {
                uiTracked.delete(anim);
                continue;
            }
            if (rate < 0) {
                const next = Math.max(0, Number(anim.currentTime ?? 0) - deltaMs * Math.abs(rate));
                anim.currentTime = next;
                if (next <= 0) {
                    if (typeof anim.finish === 'function') anim.finish();
                    uiTracked.delete(anim);
                }
                continue;
            }
            const endTime = getEndTimeMs(anim);
            if (!Number.isFinite(endTime) || endTime <= 0) {
                uiTracked.delete(anim);
                continue;
            }
            const next = Math.min(endTime, Number(anim.currentTime ?? 0) + deltaMs * rate);
            anim.currentTime = next;
            if (next >= endTime) {
                if (typeof anim.finish === 'function') anim.finish();
                uiTracked.delete(anim);
            }
        }
    };

    return {
        clear: () => {
            playbackTracked.clear();
            uiTracked.clear();
        },
        clearPlayback: () => {
            playbackTracked.clear();
        },
        sync: (player, deltaMs, speed, isPlaying) => {
            captureRunningAnimations(player);
            if (deltaMs <= 0) {
                return;
            }
            advanceUiAnimations(deltaMs);
            if (isPlaying) {
                advancePlaybackAnimations(deltaMs, speed);
            }
        },
    };
};
