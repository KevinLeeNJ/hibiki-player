import type { PreblurColorScheme } from './preblur-artwork';

export const AMBIENT_CANVAS_WIDTH = 240;
export const AMBIENT_CANVAS_HEIGHT = 135;
export const AMBIENT_IDLE_FRAME_MS = 50; // 20 FPS
export const AMBIENT_TRANSITION_FRAME_MS = 33; // 30 FPS during crossfade

const NOISE_TILE_SIZE = 128;
let cachedNoiseDataUrl: null | string | undefined;

export interface AmbientBackdropRenderer {
    dispose: () => void;
    isSupported: boolean;
    setState: (next: Partial<AmbientBackdropState>) => void;
}

export interface AmbientBackdropState {
    accent: string;
    baseImage: HTMLImageElement | null;
    colorScheme: PreblurColorScheme;
    crossfadeProgress: number;
    embedded: boolean;
    incomingImage: HTMLImageElement | null;
    paused: boolean;
}

interface RgbColor {
    b: number;
    g: number;
    r: number;
}

const DEFAULT_ACCENT_RGB: RgbColor = { b: 248, g: 189, r: 56 };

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
        b: Math.round(a.b * weightA + b.b * wB),
        g: Math.round(a.g * weightA + b.g * wB),
        r: Math.round(a.r * weightA + b.r * wB),
    };
};

const rgba = (c: RgbColor, alpha: number): string => `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha})`;

/**
 * Generates a static 64x64 monochrome grain PNG data URL once per session so
 * `.backdrop-noise` does not evaluate an SVG `feTurbulence` filter.
 */
export const getMonochromeNoiseDataUrl = (): null | string => {
    if (cachedNoiseDataUrl !== undefined) {
        return cachedNoiseDataUrl;
    }
    if (typeof document === 'undefined') {
        cachedNoiseDataUrl = null;
        return null;
    }

    const canvas = document.createElement('canvas');
    canvas.width = NOISE_TILE_SIZE;
    canvas.height = NOISE_TILE_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof ctx.createImageData !== 'function') {
        cachedNoiseDataUrl = null;
        return null;
    }

    const imgData = ctx.createImageData(NOISE_TILE_SIZE, NOISE_TILE_SIZE);
    const data = imgData.data;
    // Soft Gaussian-like mid-gray dithering (average of 3 uniform samples, narrow amplitude)
    // to prevent 8-bit gradient banding without harsh speckled grain.
    let seed = 0x13572468;
    const nextByte = (): number => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return (seed >>> 24) & 0xff;
    };
    for (let i = 0; i < data.length; i += 4) {
        const avg = (nextByte() + nextByte() + nextByte()) / 3;
        const v = Math.round(128 + (avg - 127.5) * 0.45);
        data[i] = v;
        data[i + 1] = v;
        data[i + 2] = v;
        data[i + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);

    try {
        cachedNoiseDataUrl = canvas.toDataURL('image/png');
    } catch {
        cachedNoiseDataUrl = null;
    }
    return cachedNoiseDataUrl;
};

const drawCoverImage = (
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    alpha: number,
): void => {
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    if (!iw || !ih) return;

    const overscale = 1.06;
    const scale = Math.max(AMBIENT_CANVAS_WIDTH / iw, AMBIENT_CANVAS_HEIGHT / ih) * overscale;
    const dw = iw * scale;
    const dh = ih * scale;
    const dx = (AMBIENT_CANVAS_WIDTH - dw) / 2;
    const dy = (AMBIENT_CANVAS_HEIGHT - dh) / 2;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
};

const drawOrb = (
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    radius: number,
    color: RgbColor,
    opacity: number,
): void => {
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    grad.addColorStop(0, rgba(color, opacity));
    grad.addColorStop(0.34, rgba(color, opacity * 0.55));
    grad.addColorStop(0.58, rgba(color, opacity * 0.16));
    grad.addColorStop(0.74, rgba(color, 0));

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
};

const easeOscillation = (timeMs: number, periodMs: number): number =>
    (1 - Math.cos((timeMs / periodMs) * Math.PI)) * 0.5;

export const createAmbientBackdropRenderer = (
    canvas: HTMLCanvasElement,
): AmbientBackdropRenderer => {
    canvas.width = AMBIENT_CANVAS_WIDTH;
    canvas.height = AMBIENT_CANVAS_HEIGHT;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
        return {
            dispose: () => {},
            isSupported: false,
            setState: () => {},
        };
    }

    let disposed = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;
    let rafId: number | undefined;
    const startPerf = typeof performance !== 'undefined' ? performance.now() : 0;

    const state: AmbientBackdropState = {
        accent: '#38bdf8',
        baseImage: null,
        colorScheme: 'dark',
        crossfadeProgress: 0,
        embedded: false,
        incomingImage: null,
        paused: false,
    };

    const cancelPending = () => {
        if (timerId !== undefined) {
            clearTimeout(timerId);
            timerId = undefined;
        }
        if (rafId !== undefined) {
            cancelAnimationFrame(rafId);
            rafId = undefined;
        }
    };

    const renderFrame = (now: number) => {
        const isLight = state.colorScheme === 'light';
        ctx.fillStyle = isLight ? '#f1f5f9' : state.embedded ? '#080a10' : '#121212';
        ctx.fillRect(0, 0, AMBIENT_CANVAS_WIDTH, AMBIENT_CANVAS_HEIGHT);

        const stageAlpha = isLight ? 0.55 : 1;
        if (state.baseImage) {
            drawCoverImage(ctx, state.baseImage, stageAlpha);
        }
        if (state.incomingImage && state.crossfadeProgress > 0) {
            drawCoverImage(
                ctx,
                state.incomingImage,
                stageAlpha * Math.min(1, state.crossfadeProgress),
            );
        }

        const elapsed = Math.max(0, now - startPerf);
        const primary = parseAccentRgb(state.accent);
        const secondary = mixRgb(primary, { b: 255, g: 255, r: 255 }, 0.78);
        const tertiary = mixRgb(primary, { b: 18, g: 18, r: 18 }, 0.72);

        const tA = easeOscillation(elapsed, 20000);
        const tB = easeOscillation(elapsed, 24000);
        const tC = easeOscillation(elapsed, 28000);

        const rA = AMBIENT_CANVAS_WIDTH * 0.34 * (1 + tA * 0.12);
        const cxA = AMBIENT_CANVAS_WIDTH * (-0.12 + 0.34 + tA * 0.04);
        const cyA = AMBIENT_CANVAS_HEIGHT * (-0.18 + 0.34 + tA * 0.05);
        drawOrb(ctx, cxA, cyA, rA, primary, 0.22);

        const rB = AMBIENT_CANVAS_WIDTH * 0.3 * (1.05 - tB * 0.1);
        const cxB = AMBIENT_CANVAS_WIDTH * (1.16 - 0.3 - tB * 0.05);
        const cyB = AMBIENT_CANVAS_HEIGHT * (0.14 + 0.3 + tB * 0.03);
        drawOrb(ctx, cxB, cyB, rB, secondary, 0.14);

        const rC = AMBIENT_CANVAS_WIDTH * 0.31 * (0.96 + tC * 0.14);
        const cxC = AMBIENT_CANVAS_WIDTH * (0.2 + 0.31 + tC * 0.03);
        const cyC = AMBIENT_CANVAS_HEIGHT * (1.22 - 0.31 - tC * 0.06);
        drawOrb(ctx, cxC, cyC, rC, tertiary, 0.12);

        ctx.fillStyle = isLight ? 'rgba(248, 250, 252, 0.78)' : 'rgba(14, 16, 20, 0.56)';
        ctx.fillRect(0, 0, AMBIENT_CANVAS_WIDTH, AMBIENT_CANVAS_HEIGHT);
    };

    const scheduleNext = () => {
        if (disposed || state.paused) {
            return;
        }
        const isCrossfading = state.incomingImage !== null && state.crossfadeProgress < 1;
        const interval = isCrossfading ? AMBIENT_TRANSITION_FRAME_MS : AMBIENT_IDLE_FRAME_MS;
        timerId = setTimeout(() => {
            timerId = undefined;
            if (disposed || state.paused) return;
            rafId = requestAnimationFrame((now) => {
                rafId = undefined;
                if (disposed || state.paused) return;
                renderFrame(now);
                scheduleNext();
            });
        }, interval);
    };

    return {
        dispose: () => {
            disposed = true;
            cancelPending();
        },
        isSupported: true,
        setState: (next) => {
            if (disposed) return;
            Object.assign(state, next);
            renderFrame(typeof performance !== 'undefined' ? performance.now() : 0);
            cancelPending();
            if (!state.paused) {
                scheduleNext();
            }
        },
    };
};
