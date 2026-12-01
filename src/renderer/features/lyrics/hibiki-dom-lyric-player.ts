import { DomLyricPlayer, LayoutReason } from '@applemusic-like-lyrics/core';

import { type EmphasizeWordTarget, upgradeEmphasizeAnimations } from './hibiki-emphasize-glow';
import { type HibikiWordEntry, HibikiWordMaskAnimator } from './hibiki-word-mask-animator';

interface InternalGroup {
    bgLine?: InternalLine;
    bgSlideY: SpringLike;
    bgWrapper?: HTMLElement;
    blur: number;
    element: HTMLElement;
    isActive: boolean;
    isBgFirst: boolean;
    lastBgIsHidden?: boolean;
    lastBgSlideYNum: number;
    lastBlurNum: number;
    lastIsActive?: boolean;
    lastOpacityNum: number;
    lastYNum: number;
    mainLine: InternalLine;
    opacity: number;
    posY: SpringLike;
    renderStyles: () => void;
    setTransform: (...args: unknown[]) => void;
    transitionUntilPerf?: number;
}

interface InternalLine {
    balancer?: {
        balanceLineBreaks: (
            isNonDynamic: boolean,
            hasWords: boolean,
            segmenter: Intl.Segmenter,
        ) => void;
    };
    disable: () => void;
    element: HTMLElement;
    enable: (maskAnimationTime?: number, shouldPlay?: boolean) => Promise<void> | void;
    getLine: () => { endTime: number; isBG: boolean; isDuet: boolean; startTime: number };
    isEnabled: boolean;
    lineTransforms: { scale: SpringLike };
    maskAnimator?: {
        apply: () => void;
        dispose: () => void;
        getNextTransitionTimeMs?: (absTimeMs: number) => null | number;
        pause: () => void;
        resetToStatic?: () => void;
        resume: () => void;
        setCurrentTime: (timeRelative: number, isPlaying: boolean) => void;
        setPlaybackRate?: (rate: number) => void;
    };
    rebuildElement: () => void;
    splittedWords: Array<EmphasizeWordTarget & HibikiWordEntry>;
    updateMaskImageSync: () => void;
}

interface InternalPlayerAccess {
    bottomLine?: { lineTransforms?: { posY?: SpringLike } };
    currentLyricGroups: InternalGroup[];
    enableBlur: boolean;
    getAlwaysPostpositionBackground: () => boolean;
    getCurrentTime: () => number;
    getIsPlaying: () => boolean;
    getWordFadeWidth: () => number;
    interludeDots?: { phase?: string };
    scrollState: { isAutoAlignSuspended: boolean; isTouchScrolled: boolean };
    timelineController: {
        getSnapshot: () => {
            highlightedGroups: Set<number>;
            latestHighlightedIndex?: number;
            scrollToIndex: number;
        };
    };
    visualFrame: { isNarrowViewport: boolean; latestIndex: number };
}

interface SpringLike {
    arrived: () => boolean;
    getCurrentPosition: () => number;
}

const MAX_BLUR_PX = 4;
const RETINA_HALF_PX_THRESHOLD = 0.25;
const BLUR_TRANSITION_SETTLE_MS = 450;

const snapHalfPx = (value: number): number => Math.round(value * 2) / 2;

const patchLine = (player: HibikiDomLyricPlayer, line: InternalLine): void => {
    const originalRebuild = line.rebuildElement.bind(line);
    line.rebuildElement = () => {
        originalRebuild();
        upgradeEmphasizeAnimations(line);
    };

    const originalDisable = line.disable.bind(line);
    line.disable = () => {
        originalDisable();
        line.maskAnimator?.resetToStatic?.();
    };

    line.updateMaskImageSync = () => {
        for (const word of line.splittedWords) {
            const el = word.mainElement;
            if (el) {
                word.padding = Number.parseFloat(getComputedStyle(el).paddingLeft) || 0;
                word.width = Math.max(0, el.clientWidth - word.padding * 2);
                word.height = Math.max(0, el.clientHeight - word.padding * 2);
            } else {
                word.width = 0;
                word.height = 0;
                word.padding = 0;
            }
        }
        const wordSegmenter = (DomLyricPlayer as unknown as { wordSegmenter?: Intl.Segmenter })
            .wordSegmenter;
        if (line.balancer && wordSegmenter) {
            line.balancer.balanceLineBreaks(
                player._getIsNonDynamic(),
                line.splittedWords.length > 0,
                wordSegmenter,
            );
        }
        line.maskAnimator?.dispose();
        const lineMeta = line.getLine();
        const maxEndTime = Math.max(
            0,
            ...line.splittedWords.map((w) => w.endTime),
            lineMeta.endTime,
        );
        const animator = new HibikiWordMaskAnimator(line.splittedWords, {
            lineEndTime: maxEndTime,
            lineStartTime: lineMeta.startTime,
            wordFadeWidth: player.getWordFadeWidth(),
        });
        animator.setPlaybackRate(player.getPlaybackRate());
        animator.apply();
        line.maskAnimator = animator;

        if (line.isEnabled) {
            void line.enable(player.getCurrentTime(), player.getIsPlaying());
        }
    };
};

const patchGroup = (player: HibikiDomLyricPlayer, group: InternalGroup): void => {
    const internal = player as unknown as InternalPlayerAccess;
    const originalSetTransform = group.setTransform.bind(group);

    group.setTransform = (...args: unknown[]) => {
        const prevActive = group.isActive;
        const prevBlur = group.blur;
        originalSetTransform(...args);
        if (group.isActive !== prevActive || Math.round(group.blur) !== Math.round(prevBlur)) {
            group.transitionUntilPerf = performance.now() + BLUR_TRANSITION_SETTLE_MS;
        }
    };

    group.renderStyles = () => {
        const style = group.element.style;
        const snappedY = snapHalfPx(group.posY.getCurrentPosition());
        if (Math.abs(snappedY - group.lastYNum) >= RETINA_HALF_PX_THRESHOLD) {
            group.lastYNum = snappedY;
            style.transform = `translateY(${snappedY}px)`;
        }
        if (Math.abs(group.opacity - group.lastOpacityNum) >= 0.05) {
            group.lastOpacityNum = group.opacity;
            style.opacity = String(group.opacity);
        }
        const blurVal = Math.min(MAX_BLUR_PX, Math.max(0, Math.round(group.blur)));
        if (blurVal !== group.lastBlurNum) {
            group.lastBlurNum = blurVal;
            const blurCss = blurVal > 0 ? `blur(${blurVal}px)` : 'none';
            style.filter = blurCss;
            style.setProperty('--hibiki-line-blur', blurCss);
        }

        const isMoving =
            !group.posY.arrived() ||
            !group.bgSlideY.arrived() ||
            (group.transitionUntilPerf !== undefined &&
                performance.now() < group.transitionUntilPerf);
        const nextWillChange = isMoving || group.isActive ? 'transform' : 'auto';
        if (style.willChange !== nextWillChange) {
            style.willChange = nextWillChange;
        }

        if (group.bgWrapper) {
            if (group.lastIsActive !== group.isActive) {
                group.lastIsActive = group.isActive;
                group.bgWrapper.style.setProperty('opacity', '');
                group.bgWrapper.classList.toggle('FmKaba_bgWrapperActive', group.isActive);
            }
            const slideY = group.bgSlideY.getCurrentPosition();
            const snappedSlide = snapHalfPx(slideY);
            if (Math.abs(snappedSlide - group.lastBgSlideYNum) >= RETINA_HALF_PX_THRESHOLD) {
                group.lastBgSlideYNum = snappedSlide;
                const activeProgress = Math.min(1, Math.max(0, 1 - Math.abs(slideY) / 80));
                const scaleStr = (0.8 + activeProgress * 0.2).toFixed(3);
                const shouldBgFirst =
                    !internal.getAlwaysPostpositionBackground() && group.isBgFirst;
                const bgHeight = group.bgWrapper.clientHeight || 0;
                const translateYPx = snapHalfPx((slideY / 100) * bgHeight);
                group.bgWrapper.style.marginTop = shouldBgFirst
                    ? `${snapHalfPx(-bgHeight * (1 - activeProgress))}px`
                    : '';
                group.bgWrapper.style.transform = `translateY(${translateYPx}px) scale(${scaleStr})`;
                const isHidden =
                    Math.abs(slideY - (shouldBgFirst ? 80 : -80)) < 0.1 && !group.isActive;
                if (group.lastBgIsHidden !== isHidden) {
                    group.lastBgIsHidden = isHidden;
                    group.bgWrapper.classList.toggle('FmKaba_bgWrapperHidden', isHidden);
                }
            }
        }
    };
};

/**
 * Hibiki's optimized DOM LyricPlayer subclass (Tier 1 compositor upgrade).
 * Preserves 100% of AMLL's physics, duet, BG vocal, and interlude visuals while
 * eliminating multi-word mask overdraw, text-shadow rasterization, hover blur
 * invalidation, and subpixel transform thrashing.
 */
export class HibikiDomLyricPlayer extends DomLyricPlayer {
    private onWakeRequested: (() => void) | null = null;
    private playbackRate = 1;
    private readonly wakeAbortController = new AbortController();

    constructor() {
        super();
        const el = this.getElement();
        const signal = this.wakeAbortController.signal;
        const wake = () => this.onWakeRequested?.();
        el.addEventListener('wheel', wake, { passive: true, signal });
        el.addEventListener('touchstart', wake, { passive: true, signal });
        el.addEventListener('pointerdown', wake, { passive: true, signal });
        // Override private LyricPlayerBase.resolveBlurLevel at runtime without breaking TS subclassing
        (
            this as unknown as {
                resolveBlurLevel: (
                    index: number,
                    isFocused: boolean,
                    isInViewport: boolean,
                    snapshot: { scrollToIndex: number },
                ) => number;
            }
        ).resolveBlurLevel = (index, isFocused, isInViewport, snapshot) =>
            this.computeQuantizedBlurLevel(index, isFocused, isInViewport, snapshot);
    }

    override buildLyricGroups(): void {
        super.buildLyricGroups();
        const internal = this as unknown as InternalPlayerAccess;
        for (const group of internal.currentLyricGroups) {
            patchLine(this, group.mainLine);
            if (group.bgLine) patchLine(this, group.bgLine);
            patchGroup(this, group);
        }
    }

    override calcLayout(reason: LayoutReason): void {
        super.calcLayout(reason);
        this.onWakeRequested?.();
    }

    override dispose(): void {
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
        }
        return earliest;
    }

    getPlaybackRate(): number {
        return this.playbackRate;
    }

    isAnimating(): boolean {
        const internal = this as unknown as InternalPlayerAccess;
        const now = performance.now();
        if (internal.interludeDots?.phase && internal.interludeDots.phase !== 'idle') {
            return true;
        }
        if (
            internal.bottomLine?.lineTransforms?.posY &&
            !internal.bottomLine.lineTransforms.posY.arrived()
        ) {
            return true;
        }
        for (const group of internal.currentLyricGroups) {
            if (!group.element.parentElement) continue;
            if (
                !group.posY.arrived() ||
                !group.bgSlideY.arrived() ||
                !group.mainLine.lineTransforms.scale.arrived() ||
                (group.bgLine && !group.bgLine.lineTransforms.scale.arrived()) ||
                (group.transitionUntilPerf !== undefined && now < group.transitionUntilPerf)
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
            if (group.bgLine) {
                const bgRel = Math.max(0, time - group.bgLine.getLine().startTime);
                group.bgLine.maskAnimator?.setCurrentTime(bgRel, isPlaying);
            }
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

    private computeQuantizedBlurLevel(
        index: number,
        isFocused: boolean,
        isInViewport: boolean,
        snapshot: { scrollToIndex: number },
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
        const latestIndex = internal.visualFrame?.latestIndex ?? scrollToIndex;
        const rawLevel =
            1 +
            (index < scrollToIndex
                ? Math.abs(scrollToIndex - index) + 1
                : Math.abs(index - latestIndex));
        const scaled = internal.visualFrame?.isNarrowViewport ? rawLevel * 0.8 : rawLevel;
        return Math.min(MAX_BLUR_PX, Math.max(0, Math.round(scaled)));
    }
}
