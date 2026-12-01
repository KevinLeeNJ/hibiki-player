export interface EmphasizeLineTarget {
    splittedWords: EmphasizeWordTarget[];
}

export interface EmphasizeWordTarget {
    elementAnimations: Animation[];
    shouldEmphasize?: boolean;
    subElements: HTMLElement[];
}

const TEXT_SHADOW_ALPHA_RE = /rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*([0-9.]+)\s*\)/i;

const extractGlowAlpha = (textShadow: unknown): number => {
    if (typeof textShadow !== 'string') return 0;
    const match = TEXT_SHADOW_ALPHA_RE.exec(textShadow);
    if (!match) return 0;
    const parsed = Number.parseFloat(match[1]);
    return Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed)) : 0;
};

const isEmphasizeGlowAnimation = (anim: Animation): boolean =>
    anim.id.startsWith('emphasize-word-') && !anim.id.includes('float');

const splitCharGlowAnimation = (anim: Animation, word: EmphasizeWordTarget): Animation[] => {
    const effect = anim.effect as KeyframeEffect | null;
    const charEl = effect?.target as HTMLElement | null;
    if (!effect || !charEl || typeof charEl.animate !== 'function') {
        return [anim];
    }

    const rawKeyframes = effect.getKeyframes();
    const timing = effect.getTiming();
    const duration = Number(timing.duration ?? 0);
    const delay = Number(timing.delay ?? 0);

    const transformFrames: Keyframe[] = [];
    const opacityFrames: Keyframe[] = [];

    for (const kf of rawKeyframes) {
        const offset = typeof kf.offset === 'number' ? kf.offset : undefined;
        const transform = typeof kf.transform === 'string' ? kf.transform : 'none';
        transformFrames.push(offset !== undefined ? { offset, transform } : { transform });
        opacityFrames.push(
            offset !== undefined
                ? { offset, opacity: extractGlowAlpha(kf.textShadow) }
                : { opacity: extractGlowAlpha(kf.textShadow) },
        );
    }

    const wasPaused = anim.playState === 'paused';
    const currentTime = anim.currentTime ?? 0;
    const playbackRate = anim.playbackRate;
    const id = anim.id;
    anim.cancel();

    const transformAnim = charEl.animate(transformFrames, {
        composite: 'replace',
        delay: Number.isFinite(delay) ? delay : 0,
        duration: Number.isFinite(duration) ? duration : 0,
        fill: 'both',
        id,
        iterations: 1,
    });
    transformAnim.onfinish = () => transformAnim.pause();
    transformAnim.playbackRate = playbackRate;
    transformAnim.currentTime = currentTime;
    if (wasPaused) transformAnim.pause();

    charEl.style.position = 'relative';
    const glowEl = document.createElement('span');
    glowEl.className = 'hibiki-emphasize-glow';
    glowEl.setAttribute('aria-hidden', 'true');
    glowEl.textContent = charEl.textContent ?? '';
    charEl.appendChild(glowEl);
    word.subElements.push(glowEl);

    const glowOpacityAnim = glowEl.animate(opacityFrames, {
        composite: 'replace',
        delay: Number.isFinite(delay) ? delay : 0,
        duration: Number.isFinite(duration) ? duration : 0,
        fill: 'both',
        id: `${id}-glow`,
        iterations: 1,
    });
    glowOpacityAnim.onfinish = () => glowOpacityAnim.pause();
    glowOpacityAnim.playbackRate = playbackRate;
    glowOpacityAnim.currentTime = currentTime;
    if (wasPaused) glowOpacityAnim.pause();

    return [transformAnim, glowOpacityAnim];
};

/**
 * Replaces AMLL's per-frame `textShadow` interpolation on emphasized long-note
 * characters with pure GPU-composited `transform` + static glow layer `opacity`.
 */
export const upgradeEmphasizeAnimations = (line: EmphasizeLineTarget): void => {
    for (const word of line.splittedWords) {
        if (!word.shouldEmphasize || word.elementAnimations.length === 0) {
            continue;
        }
        const nextAnimations: Animation[] = [];
        for (const anim of word.elementAnimations) {
            if (isEmphasizeGlowAnimation(anim)) {
                nextAnimations.push(...splitCharGlowAnimation(anim, word));
            } else {
                nextAnimations.push(anim);
            }
        }
        word.elementAnimations = nextAnimations;
    }
};
