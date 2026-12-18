import type { PreblurColorScheme } from './preblur-artwork';

export const AMBIENT_CANVAS_WIDTH = 160;
export const AMBIENT_CANVAS_HEIGHT = 90;
export const AMBIENT_IDLE_FRAME_MS = 40; // ~25 FPS smooth liquid paint flow while playing
export const AMBIENT_TRANSITION_FRAME_MS = 33; // 30 FPS during cover crossfade

const ORB_TEXTURE_SIZE = 64;
const MAX_ORB_TEXTURE_CACHE = 16;
const PALETTE_SAMPLE_SIZE = 8;

export interface AmbientBackdropRenderer {
    dispose: () => void;
    isSupported: boolean;
    setState: (next: Partial<AmbientBackdropState>) => void;
}

export interface AmbientBackdropState {
    accent: string;
    baseImage: HTMLImageElement | null;
    basePreblurred?: boolean;
    colorScheme: PreblurColorScheme;
    crossfadeProgress: number;
    embedded: boolean;
    fullscreen: boolean;
    incomingImage: HTMLImageElement | null;
    incomingPreblurred?: boolean;
    paused: boolean;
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

interface RgbColor {
    b: number;
    g: number;
    r: number;
}

const DEFAULT_ACCENT_RGB: RgbColor = { b: 248, g: 189, r: 56 };
const plumeSpriteCache = new Map<string, HTMLCanvasElement>();
const artworkPaletteCache = new WeakMap<HTMLImageElement, RgbColor[]>();

const PAINT_PLUMES: readonly PaintPlumeSpec[] = [
    {
        alphaDark: 0.44,
        alphaLight: 0.4,
        aspectX: 1.55,
        aspectY: 0.82,
        baseRadius: 0.46,
        freqX: 0.23,
        freqY: 0.19,
        phaseX: 0.4,
        phaseY: 1.2,
        rotSpeed: 0.14,
        warpFreq: 0.11,
    },
    {
        alphaDark: 0.4,
        alphaLight: 0.36,
        aspectX: 1.4,
        aspectY: 0.9,
        baseRadius: 0.44,
        freqX: 0.17,
        freqY: 0.25,
        phaseX: 2.3,
        phaseY: 0.5,
        rotSpeed: -0.12,
        warpFreq: 0.13,
    },
    {
        alphaDark: 0.36,
        alphaLight: 0.34,
        aspectX: 1.65,
        aspectY: 0.78,
        baseRadius: 0.42,
        freqX: 0.21,
        freqY: 0.15,
        phaseX: 4.1,
        phaseY: 2.8,
        rotSpeed: 0.1,
        warpFreq: 0.09,
    },
    {
        alphaDark: 0.34,
        alphaLight: 0.3,
        aspectX: 1.35,
        aspectY: 0.92,
        baseRadius: 0.4,
        freqX: 0.14,
        freqY: 0.22,
        phaseX: 5.2,
        phaseY: 4.4,
        rotSpeed: -0.16,
        warpFreq: 0.12,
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

const mixRgb = (a: RgbColor, b: RgbColor, weightA: number): RgbColor => {
    const wB = 1 - weightA;
    return {
        b: clampByte(a.b * weightA + b.b * wB),
        g: clampByte(a.g * weightA + b.g * wB),
        r: clampByte(a.r * weightA + b.r * wB),
    };
};

const boostSaturation = (c: RgbColor, factor: number): RgbColor => {
    const luma = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    return {
        b: clampByte(luma + (c.b - luma) * factor),
        g: clampByte(luma + (c.g - luma) * factor),
        r: clampByte(luma + (c.r - luma) * factor),
    };
};

const rgba = (c: RgbColor, alpha: number): string => `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha})`;

const buildFallbackPalette = (accent: string, scheme: PreblurColorScheme): RgbColor[] => {
    const primary = boostSaturation(parseAccentRgb(accent), 1.25);
    const warmShift: RgbColor = {
        b: clampByte(primary.b * 0.78 + 20),
        g: clampByte(primary.g * 0.92 + 28),
        r: clampByte(primary.r * 1.15 + 32),
    };
    const coolShift: RgbColor = {
        b: clampByte(primary.b * 1.15 + 34),
        g: clampByte(primary.g * 1.05 + 18),
        r: clampByte(primary.r * 0.76 + 14),
    };
    const fourth =
        scheme === 'light'
            ? mixRgb(primary, { b: 255, g: 255, r: 255 }, 0.45)
            : mixRgb(primary, { b: 24, g: 26, r: 36 }, 0.72);
    return [primary, warmShift, coolShift, fourth];
};

const sampleArtworkPalette = (
    img: HTMLImageElement | null,
    accent: string,
    scheme: PreblurColorScheme,
): RgbColor[] => {
    if (!img || typeof document === 'undefined') {
        return buildFallbackPalette(accent, scheme);
    }
    const cached = artworkPaletteCache.get(img);
    if (cached) return cached;

    const fallback = buildFallbackPalette(accent, scheme);
    try {
        const sampleCanvas = document.createElement('canvas');
        sampleCanvas.width = PALETTE_SAMPLE_SIZE;
        sampleCanvas.height = PALETTE_SAMPLE_SIZE;
        const sctx = sampleCanvas.getContext('2d');
        if (!sctx || typeof sctx.getImageData !== 'function') {
            return fallback;
        }
        sctx.drawImage(img, 0, 0, PALETTE_SAMPLE_SIZE, PALETTE_SAMPLE_SIZE);
        const { data } = sctx.getImageData(0, 0, PALETTE_SAMPLE_SIZE, PALETTE_SAMPLE_SIZE);
        const half = PALETTE_SAMPLE_SIZE / 2;
        const sums = [
            { b: 0, g: 0, n: 0, r: 0 },
            { b: 0, g: 0, n: 0, r: 0 },
            { b: 0, g: 0, n: 0, r: 0 },
            { b: 0, g: 0, n: 0, r: 0 },
        ];
        for (let y = 0; y < PALETTE_SAMPLE_SIZE; y += 1) {
            for (let x = 0; x < PALETTE_SAMPLE_SIZE; x += 1) {
                const idx = (y * PALETTE_SAMPLE_SIZE + x) * 4;
                const q = (y >= half ? 2 : 0) + (x >= half ? 1 : 0);
                sums[q].r += data[idx];
                sums[q].g += data[idx + 1];
                sums[q].b += data[idx + 2];
                sums[q].n += 1;
            }
        }
        const extracted = sums.map((q, i) => {
            if (q.n === 0) return fallback[i];
            const raw = { b: q.b / q.n, g: q.g / q.n, r: q.r / q.n };
            return boostSaturation(raw, 1.38);
        });
        artworkPaletteCache.set(img, extracted);
        return extracted;
    } catch {
        return fallback;
    }
};

const getPlumeSprite = (color: RgbColor): HTMLCanvasElement | null => {
    if (typeof document === 'undefined') return null;
    // Quantize slightly so sprite cache stays small across covers
    const qr = (color.r >> 2) << 2;
    const qg = (color.g >> 2) << 2;
    const qb = (color.b >> 2) << 2;
    const key = `${qr},${qg},${qb}`;
    const cached = plumeSpriteCache.get(key);
    if (cached) {
        plumeSpriteCache.delete(key);
        plumeSpriteCache.set(key, cached);
        return cached;
    }

    const canvas = document.createElement('canvas');
    canvas.width = ORB_TEXTURE_SIZE;
    canvas.height = ORB_TEXTURE_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof ctx.createRadialGradient !== 'function') return null;

    const half = ORB_TEXTURE_SIZE / 2;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, rgba(color, 1));
    grad.addColorStop(0.32, rgba(color, 0.68));
    grad.addColorStop(0.62, rgba(color, 0.22));
    grad.addColorStop(0.86, rgba(color, 0.04));
    grad.addColorStop(1, rgba(color, 0));

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, ORB_TEXTURE_SIZE, ORB_TEXTURE_SIZE);

    if (plumeSpriteCache.size >= MAX_ORB_TEXTURE_CACHE) {
        const oldest = plumeSpriteCache.keys().next().value;
        if (oldest !== undefined) plumeSpriteCache.delete(oldest);
    }
    plumeSpriteCache.set(key, canvas);
    return canvas;
};

export const clearOrbTextureCache = (): void => {
    plumeSpriteCache.clear();
};

const drawFlowingCoverLayer = (
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    width: number,
    height: number,
    overscan: number,
    timeSec: number,
    baseAlpha: number,
): void => {
    const iw = img.naturalWidth || img.width || width;
    const ih = img.naturalHeight || img.height || height;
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

    // Primary paint wash slowly drifting and rotating like liquid pigment
    const primaryAngle = Math.sin(timeSec * 0.14) * 0.16 + Math.cos(timeSec * 0.09) * 0.08;
    const primaryDx = Math.sin(timeSec * 0.19) * width * 0.08;
    const primaryDy = Math.cos(timeSec * 0.15) * height * 0.08;
    const primaryScale = 1.2 + 0.05 * Math.sin(timeSec * 0.13);
    drawPass(baseAlpha, primaryAngle, primaryDx, primaryDy, primaryScale);

    // Secondary counter-rotating pigment eddy blended over primary for marbled paint motion
    const eddyAngle = -Math.cos(timeSec * 0.11 + 1.1) * 0.24;
    const eddyDx = Math.cos(timeSec * 0.16 + 0.7) * width * 0.1;
    const eddyDy = Math.sin(timeSec * 0.21 + 1.9) * height * 0.1;
    const eddyScale = 1.28 + 0.06 * Math.cos(timeSec * 0.17);
    drawPass(baseAlpha * 0.44, eddyAngle, eddyDx, eddyDy, eddyScale);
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

const renderAmbientFrame = (
    ctx: CanvasRenderingContext2D,
    state: AmbientBackdropState,
    phaseMs: number,
): void => {
    const w = AMBIENT_CANVAS_WIDTH;
    const h = AMBIENT_CANVAS_HEIGHT;
    const timeSec = phaseMs / 1000;

    if (state.colorScheme === 'light') {
        ctx.fillStyle = '#f1f5f9';
    } else if (state.embedded || state.fullscreen) {
        ctx.fillStyle = '#080a10';
    } else {
        ctx.fillStyle = '#121212';
    }
    ctx.fillRect(0, 0, w, h);

    const artAlpha = state.colorScheme === 'light' ? 0.9 : 1;
    const unblurredFilter =
        state.colorScheme === 'light'
            ? 'blur(14px) saturate(170%) brightness(1.18)'
            : 'blur(14px) saturate(185%) brightness(0.84)';

    if (state.baseImage) {
        ctx.save();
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
        ctx.restore();
    }

    if (state.incomingImage && state.crossfadeProgress > 0) {
        const progress = Math.min(1, Math.max(0, state.crossfadeProgress));
        ctx.save();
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
        ctx.restore();
    }

    const palette = sampleArtworkPalette(
        state.incomingImage && state.crossfadeProgress > 0.5
            ? state.incomingImage
            : state.baseImage,
        state.accent,
        state.colorScheme,
    );
    const compositeOp: GlobalCompositeOperation =
        state.colorScheme === 'light' ? 'source-over' : 'screen';

    for (let i = 0; i < PAINT_PLUMES.length; i += 1) {
        const spec = PAINT_PLUMES[i];
        const color = palette[i % palette.length];
        const sprite = getPlumeSprite(color);
        if (!sprite) continue;

        // Domain-warped harmonic trajectory for organic liquid-paint swirling
        const warp = Math.sin(timeSec * spec.warpFreq + spec.phaseX) * 0.85;
        const nx = 0.5 + 0.42 * Math.sin(timeSec * spec.freqX + spec.phaseX + warp);
        const ny = 0.5 + 0.44 * Math.cos(timeSec * spec.freqY + spec.phaseY - warp * 0.8);
        const radiusPulse = 1 + 0.14 * Math.sin(timeSec * (spec.freqX + 0.08) + spec.phaseY);
        const angle = timeSec * spec.rotSpeed + Math.sin(timeSec * spec.warpFreq) * 0.6;
        const alpha = state.colorScheme === 'light' ? spec.alphaLight : spec.alphaDark;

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

    if (state.colorScheme === 'light') {
        ctx.fillStyle = state.fullscreen
            ? 'rgba(248, 250, 252, 0.56)'
            : 'rgba(248, 250, 252, 0.50)';
    } else {
        ctx.fillStyle = state.fullscreen ? 'rgba(8, 10, 16, 0.52)' : 'rgba(14, 16, 20, 0.46)';
    }
    ctx.fillRect(0, 0, w, h);
};

/**
 * Single 160x90 2D canvas ambient backdrop renderer with organic swirling paint motion
 * while playing (~25 FPS, 30 FPS during cover crossfades) and 0 FPS when paused/hidden.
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
    let timerId: null | ReturnType<typeof setTimeout> = null;
    let phaseMs = 0;
    let lastTickMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const state: AmbientBackdropState = {
        accent: '#38bdf8',
        baseImage: null,
        colorScheme: 'dark',
        crossfadeProgress: 0,
        embedded: false,
        fullscreen: false,
        incomingImage: null,
        paused: false,
    };

    const clearTimer = () => {
        if (timerId !== null) {
            clearTimeout(timerId);
            timerId = null;
        }
    };

    const scheduleNext = () => {
        clearTimer();
        if (disposed || state.paused) return;
        const isTransitioning = state.crossfadeProgress > 0 && state.crossfadeProgress < 1;
        const delayMs = isTransitioning ? AMBIENT_TRANSITION_FRAME_MS : AMBIENT_IDLE_FRAME_MS;
        timerId = setTimeout(() => {
            timerId = null;
            if (disposed || state.paused) return;
            const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
            phaseMs += Math.max(0, Math.min(250, now - lastTickMs));
            lastTickMs = now;
            renderAmbientFrame(ctx, state, phaseMs);
            scheduleNext();
        }, delayMs);
    };

    return {
        dispose: () => {
            disposed = true;
            clearTimer();
        },
        isSupported: true,
        setState: (next) => {
            if (disposed) return;
            Object.assign(state, next);
            lastTickMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
            renderAmbientFrame(ctx, state, phaseMs);
            scheduleNext();
        },
    };
};
