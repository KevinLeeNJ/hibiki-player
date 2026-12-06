import type { LyricPlayerBase } from '@applemusic-like-lyrics/core';

export interface WaapiStepper {
    clear: () => void;
    sync: (
        player: LyricPlayerBase | undefined,
        deltaMs: number,
        speed: number,
        isPlaying: boolean,
    ) => void;
}

/** Returns true when the renderer is running on Windows (IPC bridge or navigator platform). */
export const isWindowsRenderer = (): boolean => {
    if (typeof window !== 'undefined' && typeof window.api?.utils?.isWindows === 'function') {
        return window.api.utils.isWindows();
    }
    if (typeof navigator !== 'undefined' && typeof navigator.platform === 'string') {
        return /^Win/i.test(navigator.platform);
    }
    return false;
};

/**
 * Captures AMLL's running Web Animations on Windows and steps them manually at
 * the throttled clock cadence (~60Hz) instead of allowing Blink to repaint at
 * high display refresh rates (e.g., 165Hz).
 */
export const createWaapiStepper = (): WaapiStepper => {
    const tracked = new Set<Animation>();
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
                tracked.add(anim);
            }
        }
    };

    const advanceTrackedAnimations = (deltaMs: number, speed: number): void => {
        const step = deltaMs * speed;
        if (step <= 0) {
            return;
        }
        for (const anim of tracked) {
            if (anim.playState !== 'paused') {
                tracked.delete(anim);
                continue;
            }
            const endTime = getEndTimeMs(anim);
            if (!Number.isFinite(endTime) || endTime <= 0) {
                tracked.delete(anim);
                continue;
            }
            const next = Math.min(endTime, Number(anim.currentTime ?? 0) + step);
            anim.currentTime = next;
            if (next >= endTime) {
                tracked.delete(anim);
            }
        }
    };

    return {
        clear: () => {
            tracked.clear();
        },
        sync: (player, deltaMs, speed, isPlaying) => {
            captureRunningAnimations(player);
            if (!isPlaying || deltaMs <= 0) {
                return;
            }
            advanceTrackedAnimations(deltaMs, speed);
        },
    };
};
