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
    isInRenderRange: (includeOverscan?: boolean) => boolean;
    lastBgIsHidden?: boolean;
    lastBgSlideYNum: number;
    lastBlurNum: number;
    lastIsActive?: boolean;
    lastOpacityNum: number;
    lastYNum: number;
    mainLine: InternalLine;
    onLineSizeChange?: (size: [number, number]) => void;
    opacity: number;
    posY: SpringLike;
    renderStyles: () => void;
    setTransform: (...args: unknown[]) => void;
    top: number;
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
    scale: number;
    splittedWords: Array<EmphasizeWordTarget & HibikiWordEntry>;
    updateMaskImageSync: () => void;
}

export interface InternalPlayerAccess {
    _getIsNonDynamic: () => boolean;
    bottomLine?: { lineTransforms?: { posY?: SpringLike } };
    currentLyricGroups: InternalGroup[];
    defaultLineHeight?: number;
    element?: HTMLElement;
    enableBlur: boolean;
    getAlwaysPostpositionBackground: () => boolean;
    getCurrentTime: () => number;
    getIsPlaying: () => boolean;
    getLineHeight?: (index: number) => number;
    getOverscanPx?: () => number;
    getPlaybackRate: () => number;
    getWordFadeWidth: () => number;
    interludeDots?: {
        clearInterlude?: (immediate?: boolean) => void;
        endTime?: unknown;
        phase?: string;
        setInterlude?: (
            interlude: [unknown, unknown],
            currentTime?: unknown,
            forceReset?: boolean,
            anchorLineIndex?: number,
        ) => boolean;
        startTime?: unknown;
    };
    layoutCalculator?: {
        setLineHeight: (index: number, height: number) => void;
        updateUnmeasuredHeights: (fallbackHeight: number) => void;
    };
    lyricGroupSize?: WeakMap<InternalGroup, [number, number]>;
    onResize?: () => void;
    scrollState: { isAutoAlignSuspended: boolean; isTouchScrolled: boolean };
    size?: [number, number];
    timelineController: {
        getSnapshot: () => {
            activeInterlude?: { anchorLineIndex: number; endTime: unknown; startTime: unknown };
            currentTime?: unknown;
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
    setPosition: (pos: number) => void;
}

const MAX_BLUR_PX = 4;
const RETINA_HALF_PX_THRESHOLD = 0.25;
const EDGE_FADE_RATIO = 0.15;
const FLOAT_WORD_PREWARM_MS = 50;

export const snapHalfPx = (value: number): number => Math.round(value * 2) / 2;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

export const computeEdgeFade = (
    topY: number,
    lineHeight: number,
    viewportHeight: number,
): number => {
    if (viewportHeight <= 0) return 1;
    const edgePx = viewportHeight * EDGE_FADE_RATIO;
    if (edgePx <= 0) return 1;
    const centerY = topY + lineHeight * 0.5;
    return Math.min(clamp01(centerY / edgePx), clamp01((viewportHeight - centerY) / edgePx));
};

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

export const patchGroup = (
    player: InternalPlayerAccess,
    group: InternalGroup,
    index: number,
): void => {
    group.renderStyles = () => {
        const style = group.element.style;
        const snappedY = snapHalfPx(group.posY.getCurrentPosition());
        if (Math.abs(snappedY - group.lastYNum) >= RETINA_HALF_PX_THRESHOLD) {
            group.lastYNum = snappedY;
            style.transform = `translateY(${snappedY}px)`;
        }
        const viewportHeight = player.size?.[1] ?? 0;
        const lineHeight = player.getLineHeight?.(index) ?? 0;
        const effectiveOpacity =
            group.opacity * computeEdgeFade(snappedY, lineHeight, viewportHeight);
        if (
            Math.abs(effectiveOpacity - group.lastOpacityNum) >= 0.02 ||
            (effectiveOpacity === 0 && group.lastOpacityNum !== 0)
        ) {
            group.lastOpacityNum = effectiveOpacity;
            style.opacity = String(Math.round(effectiveOpacity * 1000) / 1000);
        }
        const blurVal = Math.min(MAX_BLUR_PX, Math.max(0, Math.round(group.blur)));
        if (blurVal !== group.lastBlurNum) {
            group.lastBlurNum = blurVal;
            const blurCss = blurVal > 0 ? `blur(${blurVal}px)` : 'none';
            style.filter = blurCss;
            style.setProperty('--hibiki-line-blur', blurCss);
        }

        const isMoving = !group.posY.arrived() || !group.bgSlideY.arrived();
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
