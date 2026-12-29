import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    hasActiveForegroundImageLoads,
    onForegroundImageLoadsIdle,
    resetImageSchedulerForTest,
    scheduleImageLoad,
} from '/@/shared/components/image/image-scheduler';

describe('image-scheduler', () => {
    beforeEach(resetImageSchedulerForTest);
    afterEach(resetImageSchedulerForTest);

    it('lets high priority start immediately while normal slots are saturated', () => {
        const normalReleases: Array<() => void> = [];
        for (let i = 0; i < 6; i += 1) {
            scheduleImageLoad('normal', (release) => normalReleases.push(release));
        }

        let extraNormalStarted = false;
        const extraNormal = scheduleImageLoad('normal', () => {
            extraNormalStarted = true;
        });
        expect(extraNormalStarted).toBe(false);

        let highStarted = false;
        let highRelease: (() => void) | undefined;
        scheduleImageLoad('high', (release) => {
            highStarted = true;
            highRelease = release;
        });
        expect(highStarted).toBe(true);

        extraNormal.cancel();
        highRelease?.();
        normalReleases.forEach((r) => r());
        expect(hasActiveForegroundImageLoads()).toBe(false);
    });

    it('runs queued normal tasks LIFO and skips cancelled ones', () => {
        const active: Array<() => void> = [];
        for (let i = 0; i < 6; i += 1) {
            scheduleImageLoad('normal', (release) => active.push(release));
        }

        const started: string[] = [];
        scheduleImageLoad('normal', () => started.push('old'));
        const mid = scheduleImageLoad('normal', () => started.push('cancelled'));
        scheduleImageLoad('normal', () => started.push('latest'));

        mid.cancel();
        active.shift()?.();
        active.shift()?.();
        expect(started).toEqual(['latest', 'old']);
    });

    it('defers low priority until foreground loads become idle', () => {
        const idleSpy = vi.fn();
        const unsub = onForegroundImageLoadsIdle(idleSpy);

        let releaseFg: (() => void) | undefined;
        scheduleImageLoad('high', (release) => {
            releaseFg = release;
        });

        let lowStarted = false;
        scheduleImageLoad('low', () => {
            lowStarted = true;
        });
        expect(lowStarted).toBe(false);

        releaseFg?.();
        expect(lowStarted).toBe(true);
        expect(idleSpy).toHaveBeenCalled();
        unsub();
    });
});
