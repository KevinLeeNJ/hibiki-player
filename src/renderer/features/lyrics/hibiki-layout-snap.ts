import { type InternalPlayerAccess } from './hibiki-lyric-patch';

const SIZE_EPSILON_PX = 0.5;

/**
 * Syncs AMLL's internal container size directly from DOM dimensions so initial
 * layout and tab reactivation do not have to wait for an async ResizeObserver tick.
 */
export const syncContainerSizeFromDom = (
    internal: InternalPlayerAccess,
    fallbackElement?: HTMLElement | null,
): boolean => {
    const el = internal.element ?? fallbackElement;
    if (!el) return false;

    const width = el.clientWidth;
    const height = el.clientHeight;
    if (width <= 0 || height <= 0) return false;

    const prev = internal.size;
    if (prev && prev[0] === width && prev[1] === height) return false;

    if (internal.size) {
        internal.size[0] = width;
        internal.size[1] = height;
    } else {
        internal.size = [width, height];
    }

    internal.layoutCalculator?.updateUnmeasuredHeights(internal.defaultLineHeight ?? height / 5);
    internal.onResize?.();
    return true;
};

/** Snaps line scale springs immediately so rebuilt/upgraded lines do not visibly shrink. */
export const snapGroupScales = (internal: InternalPlayerAccess): void => {
    for (const group of internal.currentLyricGroups) {
        group.mainLine.lineTransforms.scale.setPosition(group.mainLine.scale);
        group.bgLine?.lineTransforms.scale.setPosition(group.bgLine.scale);
    }
};

/**
 * Measures mounted group elements synchronously after a layout pass so wrapped
 * multi-line heights converge immediately instead of triggering a delayed Resize bounce.
 */
export const measureMountedGroups = (internal: InternalPlayerAccess): boolean => {
    let anyChanged = false;
    for (let i = 0; i < internal.currentLyricGroups.length; i += 1) {
        const group = internal.currentLyricGroups[i];
        if (group.element.parentElement === null) continue;

        const width = group.element.offsetWidth;
        const height = group.element.offsetHeight;
        if (height <= 0) continue;

        const prev = internal.lyricGroupSize?.get(group);
        if (
            !prev ||
            Math.abs(width - prev[0]) > SIZE_EPSILON_PX ||
            Math.abs(height - prev[1]) > SIZE_EPSILON_PX
        ) {
            internal.lyricGroupSize?.set(group, [width, height]);
            group.onLineSizeChange?.([width, height]);
            internal.layoutCalculator?.setLineHeight(i, height);
            anyChanged = true;
        }
    }
    return anyChanged;
};

/** Checks whether a group's target vertical position lies inside the render range. */
export const isTargetInRenderRange = (
    internal: InternalPlayerAccess,
    index: number,
    top: number,
): boolean => {
    const viewportHeight = internal.size?.[1] ?? 0;
    const height = internal.getLineHeight?.(index) ?? internal.defaultLineHeight ?? 0;
    if (viewportHeight <= 0 || height <= 0) return false;

    const overscan = internal.getOverscanPx?.() ?? 0;
    return top < viewportHeight + overscan && top + height > -overscan;
};

/**
 * Re-anchors an already-performing interlude without resetting delayEndMs to the
 * 500ms invisible entrance hold when lyrics are upgraded mid-interlude.
 */
export const preserveRunningInterlude = (internal: InternalPlayerAccess): boolean => {
    const dots = internal.interludeDots;
    if (!dots || dots.phase !== 'performing') return false;

    const snapshot = internal.timelineController.getSnapshot();
    const active = snapshot.activeInterlude;
    if (!active || !dots.clearInterlude || !dots.setInterlude) return false;

    dots.clearInterlude(true);
    return dots.setInterlude(
        [active.startTime, active.endTime],
        snapshot.currentTime,
        false,
        active.anchorLineIndex,
    );
};
