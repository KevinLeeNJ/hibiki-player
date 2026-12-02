// @vitest-environment jsdom
import { LayoutReason, type LyricLine } from '@applemusic-like-lyrics/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HibikiDomLyricPlayer } from './hibiki-dom-lyric-player';
import { upgradeEmphasizeAnimations } from './hibiki-emphasize-glow';
import { computeEdgeFade } from './hibiki-lyric-patch';
import { type HibikiWordEntry, HibikiWordMaskAnimator } from './hibiki-word-mask-animator';

interface MockAnimation {
    cancel: ReturnType<typeof vi.fn>;
    currentTime: null | number;
    effect: KeyframeEffect;
    id: string;
    onfinish: (() => void) | null;
    pause: ReturnType<typeof vi.fn>;
    play: ReturnType<typeof vi.fn>;
    playbackRate: number;
    playState: string;
    target: HTMLElement;
}

const createdAnimations: MockAnimation[] = [];

const installAnimateMock = () => {
    createdAnimations.length = 0;
    Element.prototype.animate = function (
        keyframes: Keyframe[] | null | PropertyIndexedKeyframes,
        options?: KeyframeAnimationOptions | number,
    ) {
        const opts = typeof options === 'number' ? { duration: options } : (options ?? {});
        const frames = Array.isArray(keyframes) ? keyframes : [];
        const target = this as HTMLElement;
        const anim: MockAnimation = {
            cancel: vi.fn(() => {
                anim.playState = 'idle';
            }),
            currentTime: 0,
            effect: {
                getKeyframes: () => frames as ComputedKeyframe[],
                getTiming: () => ({
                    delay: opts.delay ?? 0,
                    duration: opts.duration ?? 0,
                }),
                target,
            } as unknown as KeyframeEffect,
            id: opts.id ?? '',
            onfinish: null,
            pause: vi.fn(() => {
                anim.playState = 'paused';
            }),
            play: vi.fn(() => {
                anim.playState = 'running';
            }),
            playbackRate: 1,
            playState: 'paused',
            target,
        };
        createdAnimations.push(anim);
        return anim as unknown as Animation;
    };
};

let originalAnimate: typeof Element.prototype.animate | undefined;
let originalResizeObserver: typeof globalThis.ResizeObserver | undefined;

beforeEach(() => {
    originalAnimate = Element.prototype.animate;
    originalResizeObserver = globalThis.ResizeObserver;
    if (!globalThis.ResizeObserver) {
        globalThis.ResizeObserver = class {
            disconnect() {
                return undefined;
            }
            observe() {
                return undefined;
            }
            unobserve() {
                return undefined;
            }
        } as unknown as typeof ResizeObserver;
    }
    installAnimateMock();
});

afterEach(() => {
    if (originalAnimate) {
        Element.prototype.animate = originalAnimate;
    } else {
        delete (Element.prototype as { animate?: unknown }).animate;
    }
    if (originalResizeObserver) {
        globalThis.ResizeObserver = originalResizeObserver;
    } else {
        delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    }
    document.body.innerHTML = '';
});

describe('HibikiWordMaskAnimator', () => {
    const makeWord = (word: string, startTime: number, endTime: number): HibikiWordEntry => {
        const el = document.createElement('span');
        el.textContent = word;
        return {
            endTime,
            height: 40,
            mainElement: el,
            padding: 6,
            startTime,
            width: 40,
            word,
        };
    };

    it('mounts compositor transform sweep only on the currently active word and unmounts immediately after endTime', () => {
        const words = [
            makeWord('你', 1000, 1500),
            makeWord('好', 1500, 2200),
            makeWord('世', 2200, 3000),
        ];
        const animator = new HibikiWordMaskAnimator(words, {
            lineEndTime: 3000,
            lineStartTime: 1000,
            wordFadeWidth: 0.5,
        });
        animator.apply();

        for (const w of words) {
            expect(w.mainElement?.dataset.hibikiWordState).toBe('unsung');
            expect(w.mainElement?.style.maskImage).toBe('');
        }

        // Only first word active at 1200ms (timeRelative = 200) -> compositor transform sweep
        animator.setCurrentTime(200, true);
        expect(words[0].mainElement?.dataset.hibikiWordState).toBe('active');
        expect(words[0].mainElement?.dataset.hibikiSweep).toBe('compositor');
        expect(words[0].mainElement?.style.maskImage).toBe('');
        expect(words[0].mainElement?.querySelector('.hibiki-word-sweep-clip')).toBeTruthy();
        expect(words[0].mainElement?.querySelector('.hibiki-word-sweep-bright')).toBeTruthy();
        const clipAnim0 = createdAnimations.find((a) => a.id === 'fade-word-active-0-clip');
        const brightAnim0 = createdAnimations.find((a) => a.id === 'fade-word-active-0-bright');
        expect(clipAnim0).toBeDefined();
        expect(brightAnim0).toBeDefined();
        expect(
            (clipAnim0?.effect.getKeyframes() ?? []).every(
                (kf) => 'transform' in kf && !('maskPosition' in kf),
            ),
        ).toBe(true);
        expect(words[1].mainElement?.dataset.hibikiWordState).toBe('unsung');
        expect(words[1].mainElement?.style.maskImage).toBe('');
        expect(words[2].mainElement?.dataset.hibikiWordState).toBe('unsung');
        expect(words[2].mainElement?.style.maskImage).toBe('');

        // Advance to second word at 1700ms (timeRelative = 700)
        animator.setCurrentTime(700, true);
        expect(words[0].mainElement?.dataset.hibikiWordState).toBe('sung');
        expect(words[0].mainElement?.dataset.hibikiSweep).toBeUndefined();
        expect(words[0].mainElement?.childElementCount).toBe(0);
        expect(words[1].mainElement?.dataset.hibikiWordState).toBe('active');
        expect(words[1].mainElement?.dataset.hibikiSweep).toBe('compositor');
        expect(words[1].mainElement?.querySelector('.hibiki-word-sweep-clip')).toBeTruthy();
        expect(words[2].mainElement?.dataset.hibikiWordState).toBe('unsung');

        // Propagates playbackRate to both active word sweep animations
        animator.setPlaybackRate(1.5);
        const clipAnim1 = createdAnimations.find((a) => a.id === 'fade-word-active-1-clip');
        const brightAnim1 = createdAnimations.find((a) => a.id === 'fade-word-active-1-bright');
        expect(clipAnim1?.playbackRate).toBe(1.5);
        expect(brightAnim1?.playbackRate).toBe(1.5);

        // Next transition time from 1700ms is 2200ms
        expect(animator.getNextTransitionTimeMs(1700)).toBe(2200);
        expect(animator.getNextTransitionTimeMs(3000)).toBeNull();

        animator.dispose();
        expect(words[1].mainElement?.querySelector('.hibiki-word-sweep-clip')).toBeNull();
        expect(words[1].mainElement?.dataset.hibikiSweep).toBeUndefined();
        expect(words[1].mainElement?.style.maskImage).toBe('');
    });

    it('falls back to compact single-word mask-image for emphasized words', () => {
        const word = makeWord('長', 1000, 2000);
        word.shouldEmphasize = true;
        const animator = new HibikiWordMaskAnimator([word], {
            lineEndTime: 2000,
            lineStartTime: 1000,
            wordFadeWidth: 0.5,
        });
        animator.apply();
        animator.setCurrentTime(200, true);
        expect(word.mainElement?.dataset.hibikiWordState).toBe('active');
        expect(word.mainElement?.dataset.hibikiSweep).toBe('mask');
        expect(word.mainElement?.style.maskImage).toContain('linear-gradient');
        animator.dispose();
    });
});

describe('upgradeEmphasizeAnimations', () => {
    it('strips textShadow interpolation and mounts a static .hibiki-emphasize-glow opacity layer', () => {
        const charEl = document.createElement('span');
        charEl.textContent = '长';
        document.body.appendChild(charEl);

        const originalAnim = charEl.animate(
            [
                {
                    offset: 0.5,
                    textShadow: '0 0 0.25em rgba(255, 255, 255, 0.72)',
                    transform: 'matrix3d(1.1, 0, 0, 0, 0, 1.1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)',
                },
                {
                    offset: 1,
                    textShadow: '0 0 0.25em rgba(255, 255, 255, 0)',
                    transform: 'matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)',
                },
            ],
            { duration: 2000, id: 'emphasize-word-长-0' },
        );

        const word = {
            elementAnimations: [originalAnim],
            shouldEmphasize: true,
            subElements: [] as HTMLElement[],
        };

        upgradeEmphasizeAnimations({ splittedWords: [word] });

        expect(word.elementAnimations).toHaveLength(2);
        const glowSpan = charEl.querySelector('.hibiki-emphasize-glow');
        expect(glowSpan).toBeTruthy();
        expect(glowSpan?.getAttribute('aria-hidden')).toBe('true');
        expect(word.subElements).toContain(glowSpan);

        const transformFrames = (word.elementAnimations[0].effect as KeyframeEffect).getKeyframes();
        expect(transformFrames.every((kf) => !('textShadow' in kf))).toBe(true);

        const opacityFrames = (word.elementAnimations[1].effect as KeyframeEffect).getKeyframes();
        expect(opacityFrames[0].opacity).toBeCloseTo(0.72);
        expect(opacityFrames[1].opacity).toBeCloseTo(0);
    });
});

describe('HibikiDomLyricPlayer', () => {
    it('quantizes blur to 0..4 tiers, returns 0 out of viewport or when suspended, and snaps Y to 0.25px threshold', () => {
        const player = new HibikiDomLyricPlayer();
        player.setEnableBlur(true);

        const resolveBlur = (
            player as unknown as {
                resolveBlurLevel: (
                    index: number,
                    isFocused: boolean,
                    isInViewport: boolean,
                    snapshot: { scrollToIndex: number },
                ) => number;
            }
        ).resolveBlurLevel;

        expect(resolveBlur(0, true, true, { scrollToIndex: 2 })).toBe(0);
        expect(resolveBlur(0, false, false, { scrollToIndex: 2 })).toBe(0);
        expect(resolveBlur(10, false, true, { scrollToIndex: 0 })).toBe(4);
        expect(resolveBlur(2, false, true, { scrollToIndex: 2 })).toBe(1);

        // Simulate manual scroll suspension -> unblurs smoothly
        (
            player as unknown as { scrollState: { isAutoAlignSuspended: boolean } }
        ).scrollState.isAutoAlignSuspended = true;
        expect(resolveBlur(10, false, true, { scrollToIndex: 0 })).toBe(0);

        // Test group renderStyles half-pixel snapping and willChange freezing
        player.setLyricLines(
            [
                {
                    endTime: 2000,
                    isBG: false,
                    isDuet: false,
                    romanLyric: '',
                    startTime: 0,
                    translatedLyric: '',
                    words: [
                        {
                            endTime: 2000,
                            obscene: false,
                            romanWord: '',
                            startTime: 0,
                            word: 'hello',
                        },
                    ],
                },
            ],
            0,
        );

        const internal = player as unknown as {
            currentLyricGroups: Array<{
                bgSlideY: { arrived: () => boolean };
                blur: number;
                element: HTMLElement;
                isActive: boolean;
                posY: { arrived: () => boolean; setPosition: (y: number) => void };
                renderStyles: () => void;
                update: (delta?: unknown) => void;
            }>;
        };
        const group = internal.currentLyricGroups[0];
        expect(group).toBeDefined();

        group.posY.setPosition(100.1);
        group.posY.arrived = () => true;
        group.bgSlideY.arrived = () => true;
        group.blur = 2.6;
        group.isActive = false;
        group.renderStyles();

        expect(group.element.style.transform).toBe('translateY(100px)');
        expect(group.element.style.filter).toBe('blur(3px)');
        expect(group.element.style.getPropertyValue('--hibiki-line-blur')).toBe('blur(3px)');
        expect(group.element.style.willChange).toBe('auto');

        // Sub-threshold change (100.1 -> 100.2 snaps to 100, diff < 0.25) should NOT rewrite transform
        group.posY.setPosition(100.2);
        group.element.style.transform = 'translateY(999px)';
        group.renderStyles();
        expect(group.element.style.transform).toBe('translateY(999px)');

        // Viewport-only update skips unmounted offscreen groups when arrived
        group.element.remove();
        const updateSpy = vi.spyOn(group, 'update');
        player.update(16);
        expect(updateSpy).not.toHaveBeenCalled();

        player.dispose();
    });

    it('mounts in-range groups on update(0) after ContinuousScroll snap while skipping offscreen groups', () => {
        const player = new HibikiDomLyricPlayer();
        const playerEl = player.getElement();
        document.body.appendChild(playerEl);
        Object.defineProperty(playerEl, 'clientWidth', { configurable: true, value: 600 });
        Object.defineProperty(playerEl, 'clientHeight', { configurable: true, value: 400 });

        const lines: LyricLine[] = Array.from({ length: 20 }, (_, i) => ({
            endTime: (i + 1) * 3000,
            isBG: false,
            isDuet: false,
            romanLyric: '',
            startTime: i * 3000,
            translatedLyric: '',
            words: [
                {
                    endTime: (i + 1) * 3000,
                    obscene: false,
                    romanWord: '',
                    startTime: i * 3000,
                    word: `Line ${i}`,
                },
            ],
        }));

        player.setLyricLines(lines, 0);
        const internal = player as unknown as {
            currentLyricGroups: Array<{
                element: HTMLElement;
                isInRenderRange: () => boolean;
                posY: { arrived: () => boolean };
            }>;
        };

        // Snapping posY causes posY.arrived() === true before groups are mounted.
        player.calcLayout(LayoutReason.ContinuousScroll);
        expect(internal.currentLyricGroups[0].posY.arrived()).toBe(true);
        expect(internal.currentLyricGroups[0].element.parentElement).toBeNull();
        expect(player.isAnimating()).toBe(true);

        player.update(0);
        expect(internal.currentLyricGroups[0].element.parentElement).toBe(playerEl);
        const lastGroup = internal.currentLyricGroups[internal.currentLyricGroups.length - 1];
        expect(lastGroup.isInRenderRange()).toBe(false);
        expect(lastGroup.element.parentElement).toBeNull();

        player.dispose();
    });

    it('syncs container size in snapCurrentLayout and suppresses post-rebuild Resize/ConfigChange bounce', () => {
        const player = new HibikiDomLyricPlayer();
        const playerEl = player.getElement();
        document.body.appendChild(playerEl);

        const makeLines = (prefix: string): LyricLine[] => [
            {
                endTime: 2000,
                isBG: false,
                isDuet: false,
                romanLyric: '',
                startTime: 0,
                translatedLyric: '',
                words: [
                    {
                        endTime: 2000,
                        obscene: false,
                        romanWord: '',
                        startTime: 0,
                        word: `${prefix} 1`,
                    },
                ],
            },
            {
                endTime: 5000,
                isBG: false,
                isDuet: false,
                romanLyric: '',
                startTime: 2500,
                translatedLyric: '',
                words: [
                    {
                        endTime: 5000,
                        obscene: false,
                        romanWord: '',
                        startTime: 2500,
                        word: `${prefix} 2`,
                    },
                ],
            },
        ];

        // Initial mount while hidden/unlaid out (0x0) marks pendingInitialSnap.
        player.setLyricLines(makeLines('Fallback'), 0);
        player.snapCurrentLayout();

        Object.defineProperty(playerEl, 'clientWidth', { configurable: true, value: 600 });
        Object.defineProperty(playerEl, 'clientHeight', { configurable: true, value: 400 });
        player.calcLayout(LayoutReason.Resize);

        const internal = player as unknown as {
            currentLyricGroups: Array<{
                element: HTMLElement;
                mainLine: { lineTransforms: { scale: { arrived: () => boolean } } };
                posY: { arrived: () => boolean };
            }>;
            size: [number, number];
        };
        expect(internal.size).toEqual([600, 400]);
        expect(internal.currentLyricGroups[0].element.parentElement).toBe(playerEl);
        expect(internal.currentLyricGroups[0].posY.arrived()).toBe(true);
        expect(internal.currentLyricGroups[1].mainLine.lineTransforms.scale.arrived()).toBe(true);

        // Upgrading lyrics immediately snaps scale & suppresses ConfigChange bounce.
        player.setLyricLines(makeLines('Upgraded'), 100);
        player.snapCurrentLayout();
        player.calcLayout(LayoutReason.ConfigChange);
        expect(internal.currentLyricGroups[0].posY.arrived()).toBe(true);
        expect(internal.currentLyricGroups[1].posY.arrived()).toBe(true);
        expect(internal.currentLyricGroups[1].mainLine.lineTransforms.scale.arrived()).toBe(true);

        // User interaction clears post-rebuild snap so normal springs resume.
        player.calcLayout(LayoutReason.InteractionStart);
        player.setCurrentTime(3000);
        expect(internal.currentLyricGroups[0].posY.arrived()).toBe(false);

        player.dispose();
    });

    it('preserves running interlude dots without replaying the 500ms entrance hold on lyrics upgrade', () => {
        const player = new HibikiDomLyricPlayer();
        const playerEl = player.getElement();
        document.body.appendChild(playerEl);
        Object.defineProperty(playerEl, 'clientWidth', { configurable: true, value: 600 });
        Object.defineProperty(playerEl, 'clientHeight', { configurable: true, value: 400 });

        const makeInterludeLines = (label: string): LyricLine[] => [
            {
                endTime: 2000,
                isBG: false,
                isDuet: false,
                romanLyric: '',
                startTime: 0,
                translatedLyric: '',
                words: [
                    {
                        endTime: 2000,
                        obscene: false,
                        romanWord: '',
                        startTime: 0,
                        word: `${label} 1`,
                    },
                ],
            },
            {
                endTime: 15000,
                isBG: false,
                isDuet: false,
                romanLyric: '',
                startTime: 12000,
                translatedLyric: '',
                words: [
                    {
                        endTime: 15000,
                        obscene: false,
                        romanWord: '',
                        startTime: 12000,
                        word: `${label} 2`,
                    },
                ],
            },
        ];

        let now = 1000;
        const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => now);
        try {
            player.resume();
            player.setLyricLines(makeInterludeLines('Line'), 0);
            player.snapCurrentLayout();
            for (let t = 500; t <= 5000; t += 500) {
                now += 500;
                player.setCurrentTime(t);
            }
            player.update(16);

            const internal = player as unknown as {
                interludeDots: {
                    anchorTime: number;
                    phase: string;
                    snapshot: { opacity: number };
                };
            };
            expect(internal.interludeDots.phase).toBe('performing');
            expect(internal.interludeDots.snapshot.opacity).toBeGreaterThan(0);

            player.setLyricLines(makeInterludeLines('Word'), 5000);
            player.snapCurrentLayout();

            expect(internal.interludeDots.phase).toBe('performing');
            expect(internal.interludeDots.anchorTime).toBe(2000);
            expect(internal.interludeDots.snapshot.opacity).toBeGreaterThan(0);
        } finally {
            nowSpy.mockRestore();
            player.dispose();
        }
    });

    it('computes per-line edge fade across top, middle, and bottom bands', () => {
        expect(computeEdgeFade(0, 40, 0)).toBe(1);
        expect(computeEdgeFade(480, 40, 1000)).toBe(1);
        expect(computeEdgeFade(-20, 40, 1000)).toBe(0);
        expect(computeEdgeFade(980, 40, 1000)).toBe(0);
        expect(computeEdgeFade(55, 40, 1000)).toBeCloseTo(0.5);
        expect(computeEdgeFade(905, 40, 1000)).toBeCloseTo(0.5);
    });
});
