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

interface ActiveWordSweep {
    animations: Animation[];
    clipEl?: HTMLElement;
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
    delete el.dataset.hibikiSweep;
    el.style.removeProperty('mask-image');
    el.style.removeProperty('-webkit-mask-image');
    el.style.removeProperty('mask-repeat');
    el.style.removeProperty('-webkit-mask-repeat');
    el.style.removeProperty('mask-size');
    el.style.removeProperty('-webkit-mask-size');
    el.style.removeProperty('mask-position');
    el.style.removeProperty('-webkit-mask-position');
};

const buildSweepOffsets = (
    word: HibikiWordEntry,
    fadeWidth: number,
    totalWidth: number,
    isFirstWord: boolean,
    isLastWord: boolean,
): Array<{ offset: number; x: number }> => {
    const minOffset = -(totalWidth + fadeWidth);
    const rubySegments = word.ruby?.filter((r) => Boolean(r?.word?.trim())) ?? [];
    if (rubySegments.length === 0) {
        return [
            { offset: 0, x: minOffset },
            { offset: 1, x: 0 },
        ];
    }

    const duration = Math.max(1, word.endTime - word.startTime);
    const totalRubyChars = rubySegments.reduce((sum, r) => sum + r.word.length, 0) || 1;
    const widthPerChar = totalWidth / totalRubyChars;
    const points: Array<{ offset: number; x: number }> = [{ offset: 0, x: minOffset }];
    let curPos = minOffset;
    let charIdx = 0;

    for (const seg of rubySegments) {
        const segStart = Math.max(word.startTime, seg.startTime);
        const segEnd = Math.min(word.endTime, Math.max(segStart, seg.endTime));
        const startFrac = Math.min(1, Math.max(0, (segStart - word.startTime) / duration));
        const endFrac = Math.min(1, Math.max(startFrac, (segEnd - word.startTime) / duration));

        if (startFrac > (points[points.length - 1]?.offset ?? 0)) {
            points.push({ offset: startFrac, x: Math.min(0, Math.max(minOffset, curPos)) });
        }

        let movePx = seg.word.length * widthPerChar;
        if (isFirstWord && charIdx === 0) movePx += fadeWidth * 0.6;
        if (isLastWord && charIdx + seg.word.length >= totalRubyChars) movePx += fadeWidth * 0.4;
        curPos += movePx;
        charIdx += seg.word.length;

        points.push({ offset: endFrac, x: Math.min(0, Math.max(minOffset, curPos)) });
    }

    if ((points[points.length - 1]?.offset ?? 0) < 1) {
        points.push({ offset: 1, x: 0 });
    }
    return points;
};

const buildSingleWordKeyframes = (
    word: HibikiWordEntry,
    fadeWidth: number,
    isFirstWord: boolean,
    isLastWord: boolean,
): Keyframe[] =>
    buildSweepOffsets(word, fadeWidth, word.width + word.padding * 2, isFirstWord, isLastWord).map(
        (pt) => ({ maskPosition: `${pt.x}px 0`, offset: pt.offset }),
    );

/**
 * Single-active-word sweep animator. Unsung and sung words stay as lightweight
 * static text spans; the currently singing word uses a pure GPU-composited
 * `translate3d` counter-transform clip overlay (falling back to a compact
 * single-word `mask-position` sweep only for per-char emphasized words).
 */
export class HibikiWordMaskAnimator {
    private readonly activeAnimations = new Map<number, ActiveWordSweep>();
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
        for (const entry of this.activeAnimations.values()) {
            for (const anim of entry.animations) {
                anim.pause();
            }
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
        for (const [index, entry] of this.activeAnimations.entries()) {
            const word = this.words[index];
            if (!word || absTime >= word.endTime) {
                this.markWordSung(index);
                continue;
            }
            for (const anim of entry.animations) {
                if (anim.playState !== 'finished') {
                    anim.playbackRate = this.playbackRate;
                    anim.play();
                }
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
        for (const entry of this.activeAnimations.values()) {
            for (const anim of entry.animations) {
                if (anim.playbackRate !== rate) {
                    anim.playbackRate = rate;
                }
            }
        }
    }

    private clearActiveAnimation(index: number): void {
        const entry = this.activeAnimations.get(index);
        const el = this.words[index]?.mainElement;
        if (el) delete el.dataset.hibikiSweep;
        if (!entry) return;
        for (const anim of entry.animations) {
            anim.onfinish = null;
            anim.cancel();
        }
        entry.clipEl?.remove();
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
        if (word.shouldEmphasize) {
            this.mountFallbackMask(index, el, word, absTime, isPlaying);
        } else {
            this.mountCompositorSweep(index, el, word, absTime, isPlaying);
        }
    }

    private mountCompositorSweep(
        index: number,
        el: HTMLElement,
        word: HibikiWordEntry,
        absTime: number,
        isPlaying: boolean,
    ): void {
        el.dataset.hibikiSweep = 'compositor';
        const totalWidth = Math.max(1, word.width + word.padding * 2);
        const fadeWidth = Math.max(1, word.height * this.context.wordFadeWidth);
        const clipWidth = totalWidth + fadeWidth;
        const solidPercent = (totalWidth / clipWidth) * 100;

        const clipEl = document.createElement('span');
        clipEl.className = 'hibiki-word-sweep-clip';
        clipEl.setAttribute('aria-hidden', 'true');
        clipEl.style.width = `${clipWidth}px`;
        const clipMask = `linear-gradient(to right, #000 0%, #000 ${solidPercent.toFixed(2)}%, transparent 100%)`;
        clipEl.style.maskImage = clipMask;
        clipEl.style.webkitMaskImage = clipMask;
        clipEl.style.maskRepeat = 'no-repeat';
        clipEl.style.webkitMaskRepeat = 'no-repeat';
        clipEl.style.maskSize = '100% 100%';
        clipEl.style.webkitMaskSize = '100% 100%';

        const brightEl = document.createElement('span');
        brightEl.className = el.className
            ? `${el.className} hibiki-word-sweep-bright`
            : 'hibiki-word-sweep-bright';
        brightEl.style.width = `${totalWidth}px`;
        for (const child of Array.from(el.childNodes)) {
            brightEl.appendChild(child.cloneNode(true));
        }

        clipEl.appendChild(brightEl);
        el.appendChild(clipEl);

        if (typeof clipEl.animate !== 'function' || typeof brightEl.animate !== 'function') {
            this.activeAnimations.set(index, { animations: [], clipEl });
            return;
        }

        const points = buildSweepOffsets(
            word,
            fadeWidth,
            totalWidth,
            index === 0,
            index === this.words.length - 1,
        );
        const duration = Math.max(1, word.endTime - word.startTime);
        const localTime = Math.min(duration, Math.max(0, absTime - word.startTime));
        const clipAnim = clipEl.animate(
            points.map((pt) => ({ offset: pt.offset, transform: `translate3d(${pt.x}px, 0, 0)` })),
            { duration, fill: 'both', id: `fade-word-active-${index}-clip` },
        );
        const brightAnim = brightEl.animate(
            points.map((pt) => ({ offset: pt.offset, transform: `translate3d(${-pt.x}px, 0, 0)` })),
            { duration, fill: 'both', id: `fade-word-active-${index}-bright` },
        );

        clipAnim.onfinish = () => {
            if (!this.isDisposed && this.states[index] === 'active') {
                this.markWordSung(index);
            }
        };
        for (const anim of [clipAnim, brightAnim]) {
            anim.playbackRate = this.playbackRate;
            anim.currentTime = localTime;
            if (isPlaying) anim.play();
            else anim.pause();
        }
        this.activeAnimations.set(index, { animations: [clipAnim, brightAnim], clipEl });
    }

    private mountFallbackMask(
        index: number,
        el: HTMLElement,
        word: HibikiWordEntry,
        absTime: number,
        isPlaying: boolean,
    ): void {
        el.dataset.hibikiSweep = 'mask';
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
        if (isPlaying) anim.play();
        else anim.pause();
        this.activeAnimations.set(index, { animations: [anim] });
    }

    private syncActiveAnimation(
        index: number,
        word: HibikiWordEntry,
        absTime: number,
        isPlaying: boolean,
    ): void {
        const entry = this.activeAnimations.get(index);
        if (!entry || entry.animations.length === 0) return;

        const duration = Math.max(1, word.endTime - word.startTime);
        const targetLocalTime = Math.min(duration, Math.max(0, absTime - word.startTime));
        for (const anim of entry.animations) {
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
