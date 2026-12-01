import { DomLyricPlayer } from '@applemusic-like-lyrics/core';

import { type EmphasizeWordTarget, upgradeEmphasizeAnimations } from './hibiki-emphasize-glow';
import { type HibikiWordEntry, HibikiWordMaskAnimator } from './hibiki-word-mask-animator';

export interface InternalGroup {
    bgLine?: InternalLine;
    bgSlideY: SpringLike;
    bgWrapper?: HTMLElement;
    blur: number;
    commitChanges: () => void;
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
    update: (delta?: unknown) => void;
}

export interface InternalLine {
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

export interface InternalPlayerAccess {
    _getIsNonDynamic: () => boolean;
    bottomLine?: { lineTransforms?: { posY?: SpringLike } };
    currentLyricGroups: InternalGroup[];
    enableBlur: boolean;
    getAlwaysPostpositionBackground: () => boolean;
    getCurrentTime: () => number;
    getIsPlaying: () => boolean;
    getPlaybackRate: () => number;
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

export interface SpringLike {
    arrived: () => boolean;
    getCurrentPosition: () => number;
}

const MAX_BLUR_PX = 4;
const RETINA_HALF_PX_THRESHOLD = 0.25;
const BLUR_TRANSITION_SETTLE_MS = 450;
const FLOAT_WORD_PREWARM_MS = 50;

export const snapHalfPx = (value: number): number => Math.round(value * 2) / 2;

const floatTimingCache = new WeakMap<Animation, { delay: number; endTime: number }>();

const getCachedFloatTiming = (anim: Animation): { delay: number; endTime: number } => {
    const cached = floatTimingCache.get(anim);
    if (cached) return cached;
    const timing = anim.effect?.getComputedTiming?.();
    const delay = Number(timing?.delay ?? 0);
    const endTime = delay + Number(timing?.duration ?? 0);
    const entry = { delay, endTime };
    floatTimingCache.set(anim, entry);
    return entry;
};

export const syncLazyFloatAnimations = (
    line: InternalLine,
    relativeTime: number,
    isPlaying: boolean,
): void => {
    for (const word of line.splittedWords) {
        if (word.shouldEmphasize) continue;
        for (const anim of word.elementAnimations) {
            if (anim.id !== 'float-word') continue;
            const { delay, endTime } = getCachedFloatTiming(anim);
            const inWindow =
                relativeTime >= delay - FLOAT_WORD_PREWARM_MS && relativeTime < endTime;
            if (isPlaying && inWindow) {
                if (anim.playState !== 'running') {
                    anim.play();
                }
            } else if (anim.playState === 'running') {
                anim.pause();
            }
        }
    }
};

export const patchLine = (player: InternalPlayerAccess, line: InternalLine): void => {
    const originalRebuild = line.rebuildElement.bind(line);
    line.rebuildElement = () => {
        originalRebuild();
        upgradeEmphasizeAnimations(line);
    };

    const originalEnable = line.enable.bind(line);
    line.enable = async (maskAnimationTime?: number, shouldPlay?: boolean) => {
        await originalEnable(maskAnimationTime, shouldPlay);
        const rel = Math.max(
            0,
            (maskAnimationTime ?? player.getCurrentTime()) - line.getLine().startTime,
        );
        syncLazyFloatAnimations(line, rel, shouldPlay ?? player.getIsPlaying());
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

export const patchGroup = (player: InternalPlayerAccess, group: InternalGroup): void => {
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
                const shouldBgFirst = !player.getAlwaysPostpositionBackground() && group.isBgFirst;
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
