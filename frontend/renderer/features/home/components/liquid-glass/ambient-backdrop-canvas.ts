import { type PreblurColorScheme, supportsCanvas2dBlurFilter } from './preblur-artwork';

import { BoundedCache } from '/@/shared/utils/bounded-cache';

export const AMBIENT_CANVAS_WIDTH = 240;
export const AMBIENT_CANVAS_HEIGHT = 135;
export const AMBIENT_IDLE_FRAME_MS = 40; // ~25 FPS smooth liquid paint flow while playing
export const AMBIENT_TRANSITION_FRAME_MS = 33; // 30 FPS during cover crossfade
const DEFAULT_CROSSFADE_MS = 950;

const ORB_TEXTURE_SIZE = 96;
const PALETTE_SAMPLE_SIZE = 12;
const MIN_PIGMENT_DISTANCE = 95;

export interface AmbientBackdropRenderer {
    dispose: () => void;
    isSupported: boolean;
    setState: (next: Partial<AmbientBackdropState>) => void;
}

export interface AmbientBackdropState {
    accent: string;
    animateFlow?: boolean;
    baseImage: HTMLImageElement | null;
    basePreblurred?: boolean;
    colorScheme: PreblurColorScheme;
    crossfadeDurationMs?: number;
    crossfadeProgress: number;
    crossfadeStartMs?: number;
    embedded: boolean;
    fullscreen: boolean;
    incomingImage: HTMLImageElement | null;
    incomingPreblurred?: boolean;
    paused: boolean;
}

export interface RgbColor {
    b: number;
    g: number;
    r: number;
}

interface PaintPlumeSpec {
    alphaDark: number;
    alphaLight: number;
    aspectX: number;
    aspectY: number;
    baseRadius: number;
    freqX: number;
    freqY: number;
    phaseX: number;
    phaseY: number;
    rotSpeed: number;
    warpFreq: number;
}

const DEFAULT_ACCENT_RGB: RgbColor = { b: 248, g: 189, r: 56 };
const plumeSpriteCache = new BoundedCache<HTMLCanvasElement>(20);
const artworkPaletteCache = new WeakMap<
    HTMLImageElement,
    Partial<Record<PreblurColorScheme, RgbColor[]>>
>();

const PAINT_PLUMES: readonly PaintPlumeSpec[] = [
    {
        alphaDark: 0.72,
        alphaLight: 0.68,
        aspectX: 1.75,
        aspectY: 0.72,
        baseRadius: 0.44,
        freqX: 0.38,
        freqY: 0.31,
        phaseX: 0.3,
        phaseY: 1.1,
        rotSpeed: 0.28,
        warpFreq: 0.21,
    },
    {
        alphaDark: 0.68,
        alphaLight: 0.62,
        aspectX: 1.65,
        aspectY: 0.78,
        baseRadius: 0.42,
        freqX: 0.29,
        freqY: 0.42,
        phaseX: 2.2,
        phaseY: 0.6,
        rotSpeed: -0.26,
        warpFreq: 0.24,
    },
    {
        alphaDark: 0.64,
        alphaLight: 0.58,
        aspectX: 1.9,
        aspectY: 0.66,
        baseRadius: 0.4,
        freqX: 0.35,
        freqY: 0.27,
        phaseX: 4.0,
        phaseY: 2.7,
        rotSpeed: 0.22,
        warpFreq: 0.19,
    },
    {
        alphaDark: 0.6,
        alphaLight: 0.52,
        aspectX: 1.55,
        aspectY: 0.84,
        baseRadius: 0.38,
        freqX: 0.26,
        freqY: 0.37,
        phaseX: 5.1,
        phaseY: 4.3,
        rotSpeed: -0.32,
        warpFreq: 0.23,
    },
    {
        alphaDark: 0.52,
        alphaLight: 0.48,
        aspectX: 2.0,
        aspectY: 0.62,
        baseRadius: 0.34,
        freqX: 0.48,
        freqY: 0.34,
        phaseX: 1.4,
        phaseY: 3.5,
        rotSpeed: 0.36,
        warpFreq: 0.27,
    },
];

const clampByte = (v: number): number => Math.max(0, Math.min(255, Math.round(v)));

const parseAccentRgb = (color: string): RgbColor => {
    const trimmed = color.trim();
    const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
    if (hexMatch) {
        const hex = hexMatch[1];
        if (hex.length === 3) {
            return {
                b: Number.parseInt(hex[2] + hex[2], 16),
                g: Number.parseInt(hex[1] + hex[1], 16),
                r: Number.parseInt(hex[0] + hex[0], 16),
            };
        }
        return {
            b: Number.parseInt(hex.slice(4, 6), 16),
            g: Number.parseInt(hex.slice(2, 4), 16),
            r: Number.parseInt(hex.slice(0, 2), 16),
        };
    }

    const rgbMatch = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i.exec(trimmed);
    if (rgbMatch) {
        return {
            b: Math.min(255, Number.parseInt(rgbMatch[3], 10)),
            g: Math.min(255, Number.parseInt(rgbMatch[2], 10)),
            r: Math.min(255, Number.parseInt(rgbMatch[1], 10)),
        };
    }

    return DEFAULT_ACCENT_RGB;
};

const rgbToHsl = (c: RgbColor): { h: number; l: number; s: number } => {
    const r = c.r / 255;
    const g = c.g / 255;
    const b = c.b / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    if (d === 0) return { h: 0, l, s: 0 };
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = 0;
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
    return { h: h * 360, l, s };
};

const hslToRgb = (hDeg: number, s: number, l: number): RgbColor => {
    const h = (((hDeg % 360) + 360) % 360) / 360;
    const sat = Math.max(0, Math.min(1, s));
    const lum = Math.max(0, Math.min(1, l));
    if (sat === 0) {
        const v = clampByte(lum * 255);
        return { b: v, g: v, r: v };
    }
    const q = lum < 0.5 ? lum * (1 + sat) : lum + sat - lum * sat;
    const p = 2 * lum - q;
    const hueToChannel = (t: number): number => {
        let u = t;
        if (u < 0) u += 1;
        if (u > 1) u -= 1;
        if (u < 1 / 6) return p + (q - p) * 6 * u;
        if (u < 1 / 2) return q;
        if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
        return p;
    };
    return {
        b: clampByte(hueToChannel(h - 1 / 3) * 255),
        g: clampByte(hueToChannel(h) * 255),
        r: clampByte(hueToChannel(h + 1 / 3) * 255),
    };
};

const colorDistance = (a: RgbColor, b: RgbColor): number => {
    const dr = a.r - b.r;
    const dg = a.g - b.g;
    const db = a.b - b.b;
    return Math.sqrt(dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11) * 1.732;
};

/**
 * Enriches real cover colors without fabricating chroma on neutral grays/blacks/whites
 * and without shifting hues away from the artwork.
 */
const tunePigment = (c: RgbColor, scheme: PreblurColorScheme): RgbColor => {
    const hsl = rgbToHsl(c);
    // Preserve achromatic blacks/grays/whites faithfully (never turn B&W covers colorful)
    if (hsl.s < 0.12) {
        const l =
            scheme === 'light'
                ? Math.max(0.76, Math.min(0.94, hsl.l * 0.25 + 0.72))
                : Math.max(0.12, Math.min(0.68, hsl.l * 0.9 + 0.06));
        return hslToRgb(hsl.h, hsl.s * 0.5, l);
    }
    const s = scheme === 'light' ? Math.min(0.84, hsl.s * 1.05) : Math.min(0.92, hsl.s * 1.18);
    const l =
        scheme === 'light'
            ? Math.max(0.62, Math.min(0.84, hsl.l * 0.28 + 0.58))
            : Math.max(0.24, Math.min(0.66, hsl.l * 0.95 + 0.04));
    return hslToRgb(hsl.h, s, l);
};

const rgba = (c: RgbColor, alpha: number): string => `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha})`;

/**
 * Selects up to 4 visually distinct pigments that genuinely exist in the artwork samples.
 * Never invents unrelated rainbow hues: if a cover is B&W or monochrome, remaining slots
 * are filled strictly with darker/lighter tonal variations of the cover's own hue/neutral tone.
 */
export const extractDistinctPalette = (
    samples: readonly RgbColor[],
    accent: string,
    scheme: PreblurColorScheme,
): RgbColor[] => {
    if (samples.length === 0) {
        const base = tunePigment(parseAccentRgb(accent), scheme);
        const baseHsl = rgbToHsl(base);
        return [
            base,
            hslToRgb(baseHsl.h, baseHsl.s, Math.min(0.84, baseHsl.l + 0.16)),
            hslToRgb(baseHsl.h, baseHsl.s, Math.max(0.14, baseHsl.l - 0.16)),
            hslToRgb(baseHsl.h, baseHsl.s * 0.75, Math.min(0.78, baseHsl.l + 0.08)),
        ];
    }

    const candidates = samples.map((raw) => {
        const hsl = rgbToHsl(raw);
        const midLuma = 1 - Math.abs(hsl.l - 0.5) * 1.4;
        // Prefer genuinely vivid cover accents when present, while still keeping neutral tones valid
        const prominence =
            hsl.s >= 0.14 ? 0.5 + hsl.s * Math.max(0.2, midLuma) : 0.25 + midLuma * 0.25;
        return {
            color: tunePigment(raw, scheme),
            prominence,
        };
    });

    // Pick initial anchor: highest prominence real pixel from the cover
    let firstIdx = 0;
    for (let i = 1; i < candidates.length; i += 1) {
        if (candidates[i].prominence > candidates[firstIdx].prominence) {
            firstIdx = i;
        }
    }

    const picked: RgbColor[] = [candidates[firstIdx].color];

    // Greedily pick real pixels from the cover that maximize perceptual contrast (hue + lightness)
    const minThresholds = [MIN_PIGMENT_DISTANCE, 55, 28];
    for (const threshold of minThresholds) {
        while (picked.length < 4) {
            let bestIdx = -1;
            let bestMetric = -1;
            for (let i = 0; i < candidates.length; i += 1) {
                const cand = candidates[i];
                let minDist = Infinity;
                for (const existing of picked) {
                    minDist = Math.min(minDist, colorDistance(cand.color, existing));
                }
                if (minDist < threshold) continue;
                const metric = minDist * (0.7 + cand.prominence * 0.6);
                if (metric > bestMetric) {
                    bestMetric = metric;
                    bestIdx = i;
                }
            }
            if (bestIdx === -1) break;
            picked.push(candidates[bestIdx].color);
        }
        if (picked.length >= 4) break;
    }

    // If the cover is completely flat/uniform, derive only tonal (lightness) variations of its own color
    const baseHsl = rgbToHsl(picked[0]);
    const toneOffsets = [0.22, -0.2, 0.11, -0.1];
    let idx = 0;
    while (picked.length < 4) {
        const l = Math.max(0.1, Math.min(0.86, baseHsl.l + toneOffsets[idx % toneOffsets.length]));
        picked.push(hslToRgb(baseHsl.h, baseHsl.s, l));
        idx += 1;
    }

    return picked;
};

const sampleArtworkPalette = (
    img: HTMLImageElement | null,
    accent: string,
    scheme: PreblurColorScheme,
): RgbColor[] => {
    if (!img || typeof document === 'undefined') {
        return extractDistinctPalette([], accent, scheme);
    }
    const cachedByScheme = artworkPaletteCache.get(img);
    const cached = cachedByScheme?.[scheme];
    if (cached) return cached;

    try {
        const sampleCanvas = document.createElement('canvas');
        sampleCanvas.width = PALETTE_SAMPLE_SIZE;
        sampleCanvas.height = PALETTE_SAMPLE_SIZE;
        const sctx = sampleCanvas.getContext('2d');
        if (!sctx || typeof sctx.getImageData !== 'function') {
            return extractDistinctPalette([], accent, scheme);
        }
        sctx.drawImage(img, 0, 0, PALETTE_SAMPLE_SIZE, PALETTE_SAMPLE_SIZE);
        const { data } = sctx.getImageData(0, 0, PALETTE_SAMPLE_SIZE, PALETTE_SAMPLE_SIZE);
        const samples: RgbColor[] = [];
        for (let i = 0; i < data.length; i += 4) {
            if (data[i + 3] < 128) continue;
            samples.push({ b: data[i + 2], g: data[i + 1], r: data[i] });
        }
        const extracted = extractDistinctPalette(samples, accent, scheme);
        artworkPaletteCache.set(img, { ...cachedByScheme, [scheme]: extracted });
        return extracted;
    } catch {
        return extractDistinctPalette([], accent, scheme);
    }
};

const getPlumeSprite = (color: RgbColor): HTMLCanvasElement | null => {
    if (typeof document === 'undefined') return null;
    const qr = (color.r >> 2) << 2;
    const qg = (color.g >> 2) << 2;
    const qb = (color.b >> 2) << 2;
    const key = `${qr},${qg},${qb}`;
    const cached = plumeSpriteCache.get(key);
    if (cached) {
        return cached;
    }

    const canvas = document.createElement('canvas');
    canvas.width = ORB_TEXTURE_SIZE;
    canvas.height = ORB_TEXTURE_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof ctx.createRadialGradient !== 'function') return null;

    const half = ORB_TEXTURE_SIZE / 2;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    // Richer acrylic/oil pigment core with crisp yet wet-feathered edges
    grad.addColorStop(0, rgba(color, 1));
    grad.addColorStop(0.38, rgba(color, 0.84));
    grad.addColorStop(0.66, rgba(color, 0.36));
    grad.addColorStop(0.88, rgba(color, 0.08));
    grad.addColorStop(1, rgba(color, 0));

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, ORB_TEXTURE_SIZE, ORB_TEXTURE_SIZE);

    plumeSpriteCache.set(key, canvas);
    return canvas;
};

export const clearOrbTextureCache = (): void => {
    plumeSpriteCache.clear();
};

const drawFlowingCoverLayer = (
    ctx: CanvasRenderingContext2D,
    img: HTMLCanvasElement | HTMLImageElement,
    width: number,
    height: number,
    overscan: number,
    timeSec: number,
    baseAlpha: number,
): void => {
    const iw = ('naturalWidth' in img ? img.naturalWidth : img.width) || img.width || width;
    const ih = ('naturalHeight' in img ? img.naturalHeight : img.height) || img.height || height;
    if (iw <= 0 || ih <= 0) return;

    const hasTransforms =
        typeof ctx.translate === 'function' &&
        typeof ctx.rotate === 'function' &&
        typeof ctx.scale === 'function';

    const drawPass = (
        alpha: number,
        angle: number,
        offsetX: number,
        offsetY: number,
        scaleBoost: number,
    ) => {
        const scale = Math.max(width / iw, height / ih) * overscan * scaleBoost;
        const dw = iw * scale;
        const dh = ih * scale;
        ctx.save();
        ctx.globalAlpha = alpha;
        if (hasTransforms) {
            ctx.translate(width / 2 + offsetX, height / 2 + offsetY);
            ctx.rotate(angle);
            ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
        } else {
            ctx.drawImage(img, (width - dw) / 2 + offsetX, (height - dh) / 2 + offsetY, dw, dh);
        }
        ctx.restore();
    };

    const primaryAngle = Math.sin(timeSec * 0.22) * 0.22 + Math.cos(timeSec * 0.14) * 0.1;
    const primaryDx = Math.sin(timeSec * 0.28) * width * 0.11;
    const primaryDy = Math.cos(timeSec * 0.23) * height * 0.11;
    const primaryScale = 1.24 + 0.06 * Math.sin(timeSec * 0.19);
    drawPass(baseAlpha, primaryAngle, primaryDx, primaryDy, primaryScale);

    const eddyAngle = -Math.cos(timeSec * 0.18 + 1.1) * 0.3;
    const eddyDx = Math.cos(timeSec * 0.25 + 0.7) * width * 0.13;
    const eddyDy = Math.sin(timeSec * 0.31 + 1.9) * height * 0.13;
    const eddyScale = 1.32 + 0.07 * Math.cos(timeSec * 0.23);
    drawPass(baseAlpha * 0.48, eddyAngle, eddyDx, eddyDy, eddyScale);
};

const drawPaintPlume = (
    ctx: CanvasRenderingContext2D,
    sprite: HTMLCanvasElement,
    cx: number,
    cy: number,
    radius: number,
    angle: number,
    aspectX: number,
    aspectY: number,
    alpha: number,
    compositeOp: GlobalCompositeOperation,
): void => {
    const hasTransforms =
        typeof ctx.translate === 'function' &&
        typeof ctx.rotate === 'function' &&
        typeof ctx.scale === 'function';

    ctx.save();
    ctx.globalAlpha = alpha;
    if ('globalCompositeOperation' in ctx) {
        ctx.globalCompositeOperation = compositeOp;
    }
    if (hasTransforms) {
        ctx.translate(cx, cy);
        ctx.rotate(angle);
        ctx.scale(aspectX, aspectY);
        ctx.drawImage(sprite, -radius, -radius, radius * 2, radius * 2);
    } else {
        ctx.drawImage(sprite, cx - radius, cy - radius, radius * 2, radius * 2);
    }
    ctx.restore();
};

let softBlurCanvas: HTMLCanvasElement | null | undefined;

const drawSoftFallbackArtwork = (
    ctx: CanvasRenderingContext2D,
    image: CanvasImageSource,
    w: number,
    h: number,
    scale: number,
    timeSec: number,
    alpha: number,
): void => {
    if (softBlurCanvas === undefined) {
        softBlurCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
        if (softBlurCanvas) {
            softBlurCanvas.width = 16;
            softBlurCanvas.height = 16;
        }
    }
    const miniCtx = softBlurCanvas?.getContext('2d');
    if (!softBlurCanvas || !miniCtx) return;
    miniCtx.clearRect(0, 0, 16, 16);
    miniCtx.drawImage(image, 0, 0, 16, 16);
    drawFlowingCoverLayer(ctx, softBlurCanvas, w, h, scale, timeSec, alpha);
};

const renderAmbientFrame = (
    ctx: CanvasRenderingContext2D,
    state: AmbientBackdropState,
    phaseMs: number,
): void => {
    const w = AMBIENT_CANVAS_WIDTH;
    const h = AMBIENT_CANVAS_HEIGHT;
    const timeSec = phaseMs / 1000;
    const effectiveScheme: PreblurColorScheme = state.embedded ? 'dark' : state.colorScheme;

    if (effectiveScheme === 'light') {
        ctx.fillStyle = '#f8fafc';
    } else if (state.embedded || state.fullscreen) {
        ctx.fillStyle = '#080a10';
    } else {
        ctx.fillStyle = '#121212';
    }
    ctx.fillRect(0, 0, w, h);

    const artAlpha = effectiveScheme === 'light' ? 0.82 : 1;
    const unblurredFilter =
        effectiveScheme === 'light'
            ? 'blur(9px) saturate(190%) brightness(1.03)'
            : 'blur(9px) saturate(195%) brightness(0.88)';
    const canFilter = supportsCanvas2dBlurFilter();

    if (state.baseImage) {
        ctx.save();
        if (!state.basePreblurred && !canFilter) {
            drawSoftFallbackArtwork(ctx, state.baseImage, w, h, 1.25, timeSec, artAlpha);
        } else {
            if (!state.basePreblurred) {
                ctx.filter = unblurredFilter;
            }
            drawFlowingCoverLayer(
                ctx,
                state.baseImage,
                w,
                h,
                state.basePreblurred ? 1.06 : 1.25,
                timeSec,
                artAlpha,
            );
        }
        ctx.restore();
    }

    if (state.incomingImage && state.crossfadeProgress > 0) {
        const progress = Math.min(1, Math.max(0, state.crossfadeProgress));
        ctx.save();
        if (!state.incomingPreblurred && !canFilter) {
            drawSoftFallbackArtwork(
                ctx,
                state.incomingImage,
                w,
                h,
                1.25,
                timeSec,
                artAlpha * progress,
            );
        } else {
            if (!state.incomingPreblurred) {
                ctx.filter = unblurredFilter;
            }
            drawFlowingCoverLayer(
                ctx,
                state.incomingImage,
                w,
                h,
                state.incomingPreblurred ? 1.06 : 1.25,
                timeSec,
                artAlpha * progress,
            );
        }
        ctx.restore();
    }

    const palette = sampleArtworkPalette(
        state.incomingImage && state.crossfadeProgress > 0.5
            ? state.incomingImage
            : state.baseImage,
        state.accent,
        effectiveScheme,
    );

    for (let i = 0; i < PAINT_PLUMES.length; i += 1) {
        const spec = PAINT_PLUMES[i];
        const color = palette[i % palette.length];
        const sprite = getPlumeSprite(color);
        if (!sprite) continue;

        // Domain-warped fluid curl trajectory sweeping visibly across the viewport
        const warp = Math.sin(timeSec * spec.warpFreq + spec.phaseX) * 1.15;
        const nx = 0.5 + 0.46 * Math.sin(timeSec * spec.freqX + spec.phaseX + warp);
        const ny = 0.5 + 0.48 * Math.cos(timeSec * spec.freqY + spec.phaseY - warp * 0.85);
        const radiusPulse = 1 + 0.16 * Math.sin(timeSec * (spec.freqX + 0.1) + spec.phaseY);
        const angle = timeSec * spec.rotSpeed + Math.sin(timeSec * spec.warpFreq) * 0.85;
        const alpha = effectiveScheme === 'light' ? spec.alphaLight : spec.alphaDark;
        const compositeOp: GlobalCompositeOperation =
            effectiveScheme === 'light' ? 'source-over' : i % 2 === 0 ? 'screen' : 'source-over';

        drawPaintPlume(
            ctx,
            sprite,
            w * nx,
            h * ny,
            w * spec.baseRadius * radiusPulse,
            angle,
            spec.aspectX,
            spec.aspectY,
            alpha,
            compositeOp,
        );
    }
};

const nowMs = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

const easeOutExpoApprox = (t: number): number => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3.2);

/**
 * Single 240x135 2D canvas ambient backdrop renderer driven by a VSync-aligned RAF loop.
 * Renders once at 0 FPS steady state when `animateFlow` is false (except during active cover
 * crossfades), and pauses immediately to 0 FPS whenever `paused` is true.
 */
export const createAmbientBackdropRenderer = (
    canvas: HTMLCanvasElement,
): AmbientBackdropRenderer => {
    const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    if (!ctx) {
        return {
            dispose: () => {},
            isSupported: false,
            setState: () => {},
        };
    }

    canvas.width = AMBIENT_CANVAS_WIDTH;
    canvas.height = AMBIENT_CANVAS_HEIGHT;

    let disposed = false;
    let rafId: null | number = null;
    let timerId: null | ReturnType<typeof setTimeout> = null;
    let phaseMs = 0;
    let lastTickMs = nowMs();

    const state: AmbientBackdropState = {
        accent: '#38bdf8',
        animateFlow: true,
        baseImage: null,
        colorScheme: 'dark',
        crossfadeDurationMs: DEFAULT_CROSSFADE_MS,
        crossfadeProgress: 0,
        crossfadeStartMs: undefined,
        embedded: false,
        fullscreen: false,
        incomingImage: null,
        paused: false,
    };

    const hasRaf =
        typeof requestAnimationFrame === 'function' && typeof cancelAnimationFrame === 'function';

    const cancelScheduled = () => {
        if (rafId !== null) {
            if (typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(rafId);
            }
            rafId = null;
        }
        if (timerId !== null) {
            clearTimeout(timerId);
            timerId = null;
        }
    };

    const updateCrossfade = (now: number) => {
        if (state.crossfadeStartMs === undefined || !state.incomingImage) return;
        const duration = state.crossfadeDurationMs ?? DEFAULT_CROSSFADE_MS;
        if (duration <= 0) {
            state.crossfadeProgress = 1;
            state.crossfadeStartMs = undefined;
            return;
        }
        const raw = Math.min(1, Math.max(0, (now - state.crossfadeStartMs) / duration));
        state.crossfadeProgress = easeOutExpoApprox(raw);
        if (raw >= 1) {
            state.crossfadeProgress = 1;
            state.crossfadeStartMs = undefined;
        }
    };

    const isTransitioning = (): boolean =>
        Boolean(state.incomingImage) &&
        ((state.crossfadeStartMs !== undefined && state.crossfadeProgress < 1) ||
            (state.crossfadeProgress > 0 && state.crossfadeProgress < 1));

    const shouldSchedule = (): boolean => {
        if (disposed) return false;
        if (state.animateFlow === false) {
            return isTransitioning();
        }
        return !state.paused;
    };

    let lastDrawMs = 0;

    const tick = () => {
        rafId = null;
        timerId = null;
        if (disposed) return;

        const now = nowMs();
        const transitioning = isTransitioning();
        if (!transitioning && now - lastDrawMs < AMBIENT_IDLE_FRAME_MS) {
            scheduleNext();
            return;
        }
        updateCrossfade(now);
        if (state.animateFlow !== false && !state.paused) {
            phaseMs += Math.max(0, Math.min(250, now - lastTickMs));
        }
        lastTickMs = now;
        lastDrawMs = now;
        renderAmbientFrame(ctx, state, phaseMs);
        scheduleNext();
    };

    const scheduleNext = () => {
        cancelScheduled();
        if (!shouldSchedule()) return;
        const transitioning = isTransitioning();
        if (hasRaf && transitioning) {
            rafId = requestAnimationFrame(tick);
            return;
        }
        const delayMs = transitioning
            ? AMBIENT_TRANSITION_FRAME_MS
            : Math.max(4, AMBIENT_IDLE_FRAME_MS - (nowMs() - lastDrawMs));
        timerId = setTimeout(() => {
            timerId = null;
            if (disposed || !shouldSchedule()) return;
            if (hasRaf) {
                rafId = requestAnimationFrame(tick);
            } else {
                tick();
            }
        }, delayMs);
    };

    return {
        dispose: () => {
            disposed = true;
            cancelScheduled();
        },
        isSupported: true,
        setState: (next) => {
            if (disposed) return;
            Object.assign(state, next);
            if (!state.incomingImage) {
                state.crossfadeStartMs = undefined;
            } else if (
                'crossfadeProgress' in next &&
                next.crossfadeProgress === 0 &&
                !('crossfadeStartMs' in next)
            ) {
                state.crossfadeStartMs = undefined;
            }
            const now = nowMs();
            updateCrossfade(now);
            lastTickMs = now;
            renderAmbientFrame(ctx, state, phaseMs);
            scheduleNext();
        },
    };
};
