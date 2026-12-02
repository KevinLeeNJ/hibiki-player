import {
    DomLyricPlayer,
    Duration,
    LayoutReason,
    type LyricLine,
    MAX_FRAME_DELTA,
} from '@applemusic-like-lyrics/core';

import {
    isTargetInRenderRange,
    measureMountedGroups,
    preserveRunningInterlude,
    snapGroupScales,
    syncContainerSizeFromDom,
} from './hibiki-layout-snap';
import {
    type InternalPlayerAccess,
    patchGroup,
    patchLine,
    syncLazyFloatAnimations,
} from './hibiki-lyric-patch';

const MAX_BLUR_PX = 4;
const MAX_SNAP_MEASURE_PASSES = 3;

/**
 * Hibiki's optimized DOM LyricPlayer subclass (Tier 1 compositor upgrade).
 * Preserves 100% of AMLL's physics, duet, BG vocal, and interlude visuals while
 * eliminating multi-word mask overdraw, text-shadow rasterization, hover blur
 * invalidation, offscreen update thrashing, and subpixel transform thrashing.
 */
export class HibikiDomLyricPlayer extends DomLyricPlayer {
    private inSnapLayout = false;
    private onWakeRequested: (() => void) | null = null;
    private pendingInitialSnap = false;
    private playbackRate = 1;
    private postRebuildRafId: null | number = null;
    private snapPostRebuild = false;
    private readonly wakeAbortController = new AbortController();

    constructor() {
        super();
        const el = this.getElement();
        const signal = this.wakeAbortController.signal;
        const wake = () => this.onWakeRequested?.();
        el.addEventListener('wheel', wake, { passive: true, signal });
        el.addEventListener('touchstart', wake, { passive: true, signal });
        el.addEventListener('pointerdown', wake, { passive: true, signal });
        (
            this as unknown as {
                resolveBlurLevel: (
                    index: number,
                    isFocused: boolean,
                    isInViewport: boolean,
                    snapshot: { latestHighlightedIndex?: number; scrollToIndex: number },
                ) => number;
            }
        ).resolveBlurLevel = (index, isFocused, isInViewport, snapshot) =>
            this.computeQuantizedBlurLevel(index, isFocused, isInViewport, snapshot);
    }

    override buildLyricGroups(): void {
        super.buildLyricGroups();
        const internal = this as unknown as InternalPlayerAccess;
        for (let i = 0; i < internal.currentLyricGroups.length; i++) {
            const group = internal.currentLyricGroups[i];
            patchLine(internal, group.mainLine);
            if (group.bgLine) patchLine(internal, group.bgLine);
            patchGroup(internal, group, i);
        }
    }

    override calcLayout(reason: LayoutReason): void {
        if (this.inSnapLayout) {
            super.calcLayout(reason);
            return;
        }
        if (reason === LayoutReason.InteractionStart || reason === LayoutReason.DiscreteScroll) {
            this.clearPostRebuildSnap();
        }
        const internal = this as unknown as InternalPlayerAccess;
        syncContainerSizeFromDom(internal, this.getElement());
        const shouldSnap =
            (reason === LayoutReason.Resize && (this.pendingInitialSnap || this.snapPostRebuild)) ||
            (reason === LayoutReason.ConfigChange && this.snapPostRebuild);
        if (shouldSnap && (internal.size?.[1] ?? 0) > 0) {
            this.snapCurrentLayout();
            this.onWakeRequested?.();
            return;
        }
        super.calcLayout(reason);
        this.onWakeRequested?.();
    }

    override dispose(): void {
        this.clearPostRebuildSnap();
        this.wakeAbortController.abort();
        this.onWakeRequested = null;
        super.dispose();
    }

    getNextWakeupTimeMs(currentTimeMs: number): null | number {
        const internal = this as unknown as InternalPlayerAccess;
        let earliest: null | number = null;
        const consider = (t: null | number | undefined) => {
            if (typeof t === 'number' && t > currentTimeMs && (earliest === null || t < earliest)) {
                earliest = t;
            }
        };

        const highlighted = internal.timelineController.getSnapshot().highlightedGroups;
        for (const idx of highlighted) {
            const group = internal.currentLyricGroups[idx];
            if (!group) continue;
            consider(group.mainLine.maskAnimator?.getNextTransitionTimeMs?.(currentTimeMs));
            consider(group.bgLine?.maskAnimator?.getNextTransitionTimeMs?.(currentTimeMs));
        }

        for (const group of internal.currentLyricGroups) {
            const mainMeta = group.mainLine.getLine();
            consider(mainMeta.startTime);
            consider(mainMeta.endTime);
            if (group.bgLine) {
                const bgMeta = group.bgLine.getLine();
                consider(bgMeta.startTime);
                consider(bgMeta.endTime);
            }
            if (earliest !== null && mainMeta.startTime > earliest) {
                break;
            }
        }
        return earliest;
    }

    getPlaybackRate(): number {
        return this.playbackRate;
    }

    isAnimating(): boolean {
        const internal = this as unknown as InternalPlayerAccess;
        if (internal.interludeDots?.phase && internal.interludeDots.phase !== 'idle') {
            return true;
        }
        if (
            internal.bottomLine?.lineTransforms?.posY &&
            !internal.bottomLine.lineTransforms.posY.arrived()
        ) {
            return true;
        }
        for (let i = 0; i < internal.currentLyricGroups.length; i += 1) {
            const group = internal.currentLyricGroups[i];
            if (!group.element.parentElement) {
                if (
                    group.isInRenderRange() ||
                    (!group.posY.arrived() && isTargetInRenderRange(internal, i, group.top))
                ) {
                    return true;
                }
                continue;
            }
            if (
                !group.posY.arrived() ||
                !group.bgSlideY.arrived() ||
                !group.mainLine.lineTransforms.scale.arrived() ||
                (group.bgLine && !group.bgLine.lineTransforms.scale.arrived())
            ) {
                return true;
            }
        }
        return false;
    }

    override setCurrentTime(time: number, isSeek = false): void {
        super.setCurrentTime(time, isSeek);
        if (!Number.isFinite(time)) return;
        const internal = this as unknown as InternalPlayerAccess;
        const isPlaying = internal.getIsPlaying();
        const highlighted = internal.timelineController.getSnapshot().highlightedGroups;
        for (const idx of highlighted) {
            const group = internal.currentLyricGroups[idx];
            if (!group) continue;
            const mainRel = Math.max(0, time - group.mainLine.getLine().startTime);
            group.mainLine.maskAnimator?.setCurrentTime(mainRel, isPlaying);
            syncLazyFloatAnimations(group.mainLine, mainRel, isPlaying);
            if (group.bgLine) {
                const bgRel = Math.max(0, time - group.bgLine.getLine().startTime);
                group.bgLine.maskAnimator?.setCurrentTime(bgRel, isPlaying);
                syncLazyFloatAnimations(group.bgLine, bgRel, isPlaying);
            }
        }
    }

    override setLyricLines(lines: LyricLine[], initialTime = 0): void {
        const internal = this as unknown as InternalPlayerAccess;
        const wasReplacing = internal.currentLyricGroups.length > 0;
        const wasInterludePerforming = internal.interludeDots?.phase === 'performing';
        this.armPostRebuildSnap();
        super.setLyricLines(lines, initialTime);
        if (wasReplacing && wasInterludePerforming && preserveRunningInterlude(internal)) {
            this.inSnapLayout = true;
            try {
                super.calcLayout(LayoutReason.ContinuousScroll);
            } finally {
                this.inSnapLayout = false;
            }
            this.update(0);
        }
    }

    setOnWakeRequested(cb: (() => void) | null): void {
        this.onWakeRequested = cb;
    }

    setPlaybackRate(rate: number): void {
        if (!Number.isFinite(rate) || rate <= 0) return;
        this.playbackRate = rate;
        const internal = this as unknown as InternalPlayerAccess;
        for (const group of internal.currentLyricGroups) {
            group.mainLine.maskAnimator?.setPlaybackRate?.(rate);
            group.bgLine?.maskAnimator?.setPlaybackRate?.(rate);
            for (const word of group.mainLine.splittedWords) {
                for (const anim of word.elementAnimations) {
                    if (anim.playbackRate !== rate) anim.playbackRate = rate;
                }
            }
            if (group.bgLine) {
                for (const word of group.bgLine.splittedWords) {
                    for (const anim of word.elementAnimations) {
                        if (anim.playbackRate !== rate) anim.playbackRate = rate;
                    }
                }
            }
        }
    }

    /**
     * Synchronously resolves container dimensions, mounts visible groups, measures
     * wrapped heights, and snaps position/scale springs to avoid post-mount blanks or jumps.
     */
    snapCurrentLayout(): void {
        const internal = this as unknown as InternalPlayerAccess;
        syncContainerSizeFromDom(internal, this.getElement());
        this.inSnapLayout = true;
        try {
            if ((internal.size?.[1] ?? 0) <= 0) {
                this.pendingInitialSnap = true;
                super.calcLayout(LayoutReason.ContinuousScroll);
                snapGroupScales(internal);
                this.update(0);
                return;
            }

            this.pendingInitialSnap = false;
            for (let pass = 0; pass < MAX_SNAP_MEASURE_PASSES; pass += 1) {
                super.calcLayout(LayoutReason.ContinuousScroll);
                snapGroupScales(internal);
                this.update(0);
                if (!measureMountedGroups(internal)) {
                    break;
                }
            }
            super.calcLayout(LayoutReason.ContinuousScroll);
            snapGroupScales(internal);
            this.update(0);
        } finally {
            this.inSnapLayout = false;
        }
    }

    override update(delta = 0): void {
        const clamped = Duration.min(Duration.fromMillis(delta), MAX_FRAME_DELTA);
        const baseProto = Object.getPrototypeOf(DomLyricPlayer.prototype) as {
            update?: (d: number) => void;
        };
        baseProto.update?.call(this, Duration.asMillis(clamped));
        const internal = this as unknown as InternalPlayerAccess & {
            element: HTMLElement;
            isPageVisible: boolean;
            supportMaskImage: boolean;
        };
        if (!internal.supportMaskImage) {
            internal.element.style.setProperty('--amll-player-time', `${this.getCurrentTime()}`);
        }
        if (!internal.isPageVisible) return;
        for (const group of internal.currentLyricGroups) {
            if (
                group.element.parentElement !== null ||
                !group.posY.arrived() ||
                group.isInRenderRange()
            ) {
                group.update(clamped);
                group.commitChanges();
            }
        }
    }

    private armPostRebuildSnap(): void {
        this.clearPostRebuildSnap();
        this.snapPostRebuild = true;
        if (typeof requestAnimationFrame !== 'function') {
            return;
        }
        this.postRebuildRafId = requestAnimationFrame(() => {
            this.postRebuildRafId = requestAnimationFrame(() => {
                this.postRebuildRafId = null;
                this.snapPostRebuild = false;
            });
        });
    }

    private clearPostRebuildSnap(): void {
        if (this.postRebuildRafId !== null && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(this.postRebuildRafId);
        }
        this.postRebuildRafId = null;
        this.snapPostRebuild = false;
    }

    private computeQuantizedBlurLevel(
        index: number,
        isFocused: boolean,
        isInViewport: boolean,
        snapshot: { latestHighlightedIndex?: number; scrollToIndex: number },
    ): number {
        const internal = this as unknown as InternalPlayerAccess;
        if (!internal.enableBlur || !isInViewport) return 0;
        if (
            internal.scrollState.isAutoAlignSuspended ||
            internal.scrollState.isTouchScrolled ||
            isFocused
        ) {
            return 0;
        }
        const scrollToIndex = snapshot.scrollToIndex;
        const latestIndex = Math.max(
            scrollToIndex,
            snapshot.latestHighlightedIndex ?? internal.visualFrame?.latestIndex ?? scrollToIndex,
        );
        const rawLevel =
            1 +
            (index < scrollToIndex
                ? Math.abs(scrollToIndex - index) + 1
                : Math.abs(index - latestIndex));
        const scaled = internal.visualFrame?.isNarrowViewport ? rawLevel * 0.8 : rawLevel;
        return Math.min(MAX_BLUR_PX, Math.max(0, Math.round(scaled)));
    }
}
