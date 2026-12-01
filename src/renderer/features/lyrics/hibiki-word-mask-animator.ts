export interface HibikiWordEntry {
    endTime: number;
    height: number;
    mainElement?: HTMLElement;
    padding: number;
    ruby?: HibikiWordRubySegment[];
    shouldEmphasize?: boolean;
    startTime: number;
    width: number;
    word: string;
}

export interface HibikiWordMaskContext {
    lineEndTime: number;
    lineStartTime: number;
    wordFadeWidth: number;
}

export interface HibikiWordRubySegment {
    endTime: number;
    startTime: number;
    word: string;
}

type WordMaskState = 'active' | 'sung' | 'unsung';

const generateFadeGradient = (widthRatio: number): [string, number] => {
    const safeRatio = Number.isFinite(widthRatio) && widthRatio > 0 ? widthRatio : 0.25;
    const totalAspect = 2 + safeRatio;
    const halfFadePercent = (safeRatio / totalAspect) * 50;
    const leftPercent = 50 - halfFadePercent;
    const rightPercent = 50 + halfFadePercent;
    const bright = 'rgb(0 0 0 / var(--bright-mask-alpha, 1))';
    const dark = 'rgb(0 0 0 / var(--dark-mask-alpha, 0.32))';
    return [
        `linear-gradient(to right, ${bright} ${leftPercent}%, ${dark} ${rightPercent}%)`,
        totalAspect,
    ];
};

const clearWordMaskStyles = (el: HTMLElement): void => {
    el.style.removeProperty('mask-image');
    el.style.removeProperty('-webkit-mask-image');
    el.style.removeProperty('mask-repeat');
    el.style.removeProperty('-webkit-mask-repeat');
    el.style.removeProperty('mask-size');
    el.style.removeProperty('-webkit-mask-size');
    el.style.removeProperty('mask-position');
    el.style.removeProperty('-webkit-mask-position');
};

const buildSingleWordKeyframes = (
    word: HibikiWordEntry,
    fadeWidth: number,
    isFirstWord: boolean,
    isLastWord: boolean,
): Keyframe[] => {
    const duration = Math.max(1, word.endTime - word.startTime);
    const minOffset = -(word.width + word.padding * 2 + fadeWidth);
    const rubySegments = word.ruby?.filter((r) => Boolean(r?.word?.trim())) ?? [];

    if (rubySegments.length === 0) {
        const startOffset = Math.min(minOffset, -word.width - word.padding - fadeWidth);
        const endOffset = isLastWord ? 0 : Math.min(0, -word.padding + fadeWidth * 0.25);
        return [
            { maskPosition: `${startOffset}px 0`, offset: 0 },
            { maskPosition: `${Math.max(minOffset, Math.min(0, endOffset))}px 0`, offset: 1 },
        ];
    }

    const totalRubyChars = rubySegments.reduce((sum, r) => sum + r.word.length, 0) || 1;
    const widthPerChar = word.width / totalRubyChars;
    const frames: Keyframe[] = [];
    let curPos = -word.width - word.padding - fadeWidth;
    frames.push({ maskPosition: `${Math.max(minOffset, curPos)}px 0`, offset: 0 });

    let charIdx = 0;
    for (const seg of rubySegments) {
        const segStart = Math.max(word.startTime, seg.startTime);
        const segEnd = Math.min(word.endTime, Math.max(segStart, seg.endTime));
        const startFrac = Math.min(1, Math.max(0, (segStart - word.startTime) / duration));
        const endFrac = Math.min(1, Math.max(startFrac, (segEnd - word.startTime) / duration));

        if (startFrac > (frames[frames.length - 1]?.offset ?? 0)) {
            frames.push({
                maskPosition: `${Math.min(0, Math.max(minOffset, curPos))}px 0`,
                offset: startFrac,
            });
        }

        let movePx = seg.word.length * widthPerChar;
        if (isFirstWord && charIdx === 0) movePx += fadeWidth * 1.1;
        if (isLastWord && charIdx + seg.word.length >= totalRubyChars) movePx += fadeWidth * 0.4;
        curPos += movePx;
        charIdx += seg.word.length;

        frames.push({
            maskPosition: `${Math.min(0, Math.max(minOffset, curPos))}px 0`,
            offset: endFrac,
        });
    }

    if ((frames[frames.length - 1]?.offset ?? 0) < 1) {
        frames.push({ maskPosition: '0px 0', offset: 1 });
    }
    return frames;
};

/**
 * Single-active-word mask animator. Unsung and sung words stay as lightweight
 * static text spans without CSS `mask-image` or WAAPI timelines; only the
 * currently singing word mounts a single-element `mask-position` WAAPI sweep
 * with zero DOM node creation or layout invalidation.
 */
export class HibikiWordMaskAnimator {
    private readonly activeAnimations = new Map<number, Animation>();
    private readonly context: HibikiWordMaskContext;
    private isDisposed = false;
    private lastTimeRelative = 0;
    private playbackRate = 1;
    private readonly states: WordMaskState[];
    private readonly words: HibikiWordEntry[];

    constructor(words: HibikiWordEntry[], context: HibikiWordMaskContext) {
        this.words = words;
        this.context = context;
        this.states = new Array<WordMaskState>(words.length).fill('unsung');
    }

    apply(): void {
        for (let i = 0; i < this.words.length; i++) {
            const el = this.words[i].mainElement;
            if (!el) continue;
            this.clearActiveAnimation(i);
            this.states[i] = 'unsung';
            el.dataset.hibikiWordState = 'unsung';
            clearWordMaskStyles(el);
        }
    }

    dispose(): void {
        this.isDisposed = true;
        for (const index of Array.from(this.activeAnimations.keys())) {
            this.clearActiveAnimation(index);
        }
        for (const word of this.words) {
            const el = word.mainElement;
            if (el) {
                delete el.dataset.hibikiWordState;
                clearWordMaskStyles(el);
            }
        }
    }

    getNextTransitionTimeMs(absTimeMs: number): null | number {
        let earliest: null | number = null;
        for (const word of this.words) {
            if (word.startTime > absTimeMs && (earliest === null || word.startTime < earliest)) {
                earliest = word.startTime;
            }
            if (word.endTime > absTimeMs && (earliest === null || word.endTime < earliest)) {
                earliest = word.endTime;
            }
        }
        return earliest;
    }

    pause(): void {
        for (const anim of this.activeAnimations.values()) {
            anim.pause();
        }
    }

    resetToStatic(): void {
        for (const index of Array.from(this.activeAnimations.keys())) {
            this.clearActiveAnimation(index);
        }
        for (let i = 0; i < this.words.length; i++) {
            const el = this.words[i].mainElement;
            this.states[i] = 'unsung';
            if (el) {
                el.dataset.hibikiWordState = 'unsung';
                clearWordMaskStyles(el);
            }
        }
    }

    resume(): void {
        const absTime = this.context.lineStartTime + this.lastTimeRelative;
        for (const [index, anim] of this.activeAnimations.entries()) {
            const word = this.words[index];
            if (!word || absTime >= word.endTime) {
                this.markWordSung(index);
                continue;
            }
            if (anim.playState !== 'finished') {
                anim.playbackRate = this.playbackRate;
                anim.play();
            }
        }
    }

    setCurrentTime(timeRelative: number, isPlaying: boolean): void {
        if (this.isDisposed) return;
        this.lastTimeRelative = Math.max(0, timeRelative);
        const absTime = this.context.lineStartTime + this.lastTimeRelative;

        for (let i = 0; i < this.words.length; i++) {
            const word = this.words[i];
            const el = word.mainElement;
            if (!el) continue;

            const hasDuration = word.endTime > word.startTime;
            let nextState: WordMaskState;
            if (absTime >= word.endTime) {
                nextState = 'sung';
            } else if (hasDuration && absTime >= word.startTime) {
                nextState = 'active';
            } else {
                nextState = 'unsung';
            }

            if (nextState !== this.states[i]) {
                this.transitionWordState(i, el, word, nextState, absTime, isPlaying);
            } else if (nextState === 'active') {
                this.syncActiveAnimation(i, word, absTime, isPlaying);
            }
        }
    }

    setPlaybackRate(rate: number): void {
        if (!Number.isFinite(rate) || rate <= 0) return;
        this.playbackRate = rate;
        for (const anim of this.activeAnimations.values()) {
            if (anim.playbackRate !== rate) {
                anim.playbackRate = rate;
            }
        }
    }

    private clearActiveAnimation(index: number): void {
        const anim = this.activeAnimations.get(index);
        if (!anim) return;
        anim.onfinish = null;
        anim.cancel();
        this.activeAnimations.delete(index);
    }

    private markWordSung(index: number): void {
        const word = this.words[index];
        const el = word?.mainElement;
        this.clearActiveAnimation(index);
        this.states[index] = 'sung';
        if (el) {
            el.dataset.hibikiWordState = 'sung';
            clearWordMaskStyles(el);
        }
    }

    private mountActiveMask(
        index: number,
        el: HTMLElement,
        word: HibikiWordEntry,
        absTime: number,
        isPlaying: boolean,
    ): void {
        el.dataset.hibikiWordState = 'active';
        const fadeWidth = Math.max(1, word.height * this.context.wordFadeWidth);
        const totalWidth = Math.max(1, word.width + word.padding * 2);
        const [maskImage, totalAspect] = generateFadeGradient(fadeWidth / totalWidth);
        const maskSize = `${totalAspect * 100}% 100%`;

        el.style.maskImage = maskImage;
        el.style.webkitMaskImage = maskImage;
        el.style.maskRepeat = 'no-repeat';
        el.style.webkitMaskRepeat = 'no-repeat';
        el.style.maskSize = maskSize;
        el.style.webkitMaskSize = maskSize;

        if (typeof el.animate !== 'function') {
            return;
        }

        const frames = buildSingleWordKeyframes(
            word,
            fadeWidth,
            index === 0,
            index === this.words.length - 1,
        );
        const duration = Math.max(1, word.endTime - word.startTime);
        const anim = el.animate(frames, {
            duration,
            fill: 'both',
            id: `fade-word-active-${index}`,
        });
        anim.playbackRate = this.playbackRate;
        anim.currentTime = Math.min(duration, Math.max(0, absTime - word.startTime));
        anim.onfinish = () => {
            if (!this.isDisposed && this.states[index] === 'active') {
                this.markWordSung(index);
            }
        };
        if (isPlaying) {
            anim.play();
        } else {
            anim.pause();
        }
        this.activeAnimations.set(index, anim);
    }

    private syncActiveAnimation(
        index: number,
        word: HibikiWordEntry,
        absTime: number,
        isPlaying: boolean,
    ): void {
        const anim = this.activeAnimations.get(index);
        if (!anim) return;

        const duration = Math.max(1, word.endTime - word.startTime);
        const targetLocalTime = Math.min(duration, Math.max(0, absTime - word.startTime));
        const currentLocalTime = Number(anim.currentTime ?? 0);
        if (Math.abs(currentLocalTime - targetLocalTime) > 40) {
            anim.currentTime = targetLocalTime;
        }
        anim.playbackRate = this.playbackRate;
        if (isPlaying) {
            if (anim.playState !== 'running') anim.play();
        } else if (anim.playState === 'running') {
            anim.pause();
        }
    }

    private transitionWordState(
        index: number,
        el: HTMLElement,
        word: HibikiWordEntry,
        nextState: WordMaskState,
        absTime: number,
        isPlaying: boolean,
    ): void {
        this.clearActiveAnimation(index);
        this.states[index] = nextState;

        if (nextState !== 'active') {
            el.dataset.hibikiWordState = nextState;
            clearWordMaskStyles(el);
            return;
        }

        this.mountActiveMask(index, el, word, absTime, isPlaying);
    }
}
