import type { PreblurColorScheme } from './preblur-artwork';

export const AMBIENT_CANVAS_WIDTH = 160;
export const AMBIENT_CANVAS_HEIGHT = 90;
export const AMBIENT_IDLE_FRAME_MS = 100; // 10 FPS steady-state drift
export const AMBIENT_TRANSITION_FRAME_MS = 33; // 30 FPS during cover crossfade

const ORB_TEXTURE_SIZE = 64;
const MAX_ORB_TEXTURE_CACHE = 8;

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

interface OrbSpriteSet {
    primary: HTMLCanvasElement;
    secondary: HTMLCanvasElement;
    tertiary: HTMLCanvasElement;
}

interface RgbColor {
    b: number;
    g: number;
    r: number;
}

const DEFAULT_ACCENT_RGB: RgbColor = { b: 248, g: 189, r: 56 };
const orbSpriteCache = new Map<string, OrbSpriteSet>();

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

const createOrbSprite = (color: RgbColor): HTMLCanvasElement | null => {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = ORB_TEXTURE_SIZE;
    canvas.height = ORB_TEXTURE_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof ctx.createRadialGradient !== 'function') return null;

    const half = ORB_TEXTURE_SIZE / 2;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, rgba(color, 1));
    grad.addColorStop(0.34, rgba(color, 0.55));
    grad.addColorStop(0.58, rgba(color, 0.16));
    grad.addColorStop(0.74, rgba(color, 0));

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, ORB_TEXTURE_SIZE, ORB_TEXTURE_SIZE);
    return canvas;
};

const getOrbSprites = (accent: string, scheme: PreblurColorScheme): null | OrbSpriteSet => {
    const cacheKey = `${scheme}:${accent}`;
    const cached = orbSpriteCache.get(cacheKey);
    if (cached) {
        orbSpriteCache.delete(cacheKey);
        orbSpriteCache.set(cacheKey, cached);
        return cached;
    }

    const primaryColor = parseAccentRgb(accent);
    const secondaryColor = mixRgb(primaryColor, { b: 255, g: 255, r: 255 }, 0.78);
    const tertiaryColor =
        scheme === 'light'
            ? mixRgb(primaryColor, { b: 255, g: 255, r: 255 }, 0.3)
            : mixRgb(primaryColor, { b: 18, g: 18, r: 18 }, 0.72);

    const primary = createOrbSprite(primaryColor);
    const secondary = createOrbSprite(secondaryColor);
    const tertiary = createOrbSprite(tertiaryColor);
    if (!primary || !secondary || !tertiary) return null;

    const set: OrbSpriteSet = { primary, secondary, tertiary };
    if (orbSpriteCache.size >= MAX_ORB_TEXTURE_CACHE) {
        const oldest = orbSpriteCache.keys().next().value;
        if (oldest !== undefined) orbSpriteCache.delete(oldest);
    }
    orbSpriteCache.set(cacheKey, set);
    return set;
};

export const clearOrbTextureCache = (): void => {
    orbSpriteCache.clear();
};

const drawCoverImage = (
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    width: number,
    height: number,
    overscan: number,
): void => {
    const iw = img.naturalWidth || img.width || width;
    const ih = img.naturalHeight || img.height || height;
    if (iw <= 0 || ih <= 0) return;
    const scale = Math.max(width / iw, height / ih) * overscan;
    const dw = iw * scale;
    const dh = ih * scale;
    ctx.drawImage(img, (width - dw) / 2, (height - dh) / 2, dw, dh);
};

const drawOrb = (
    ctx: CanvasRenderingContext2D,
    sprite: HTMLCanvasElement,
    cx: number,
    cy: number,
    radius: number,
    alpha: number,
): void => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.drawImage(sprite, cx - radius, cy - radius, radius * 2, radius * 2);
    ctx.restore();
};

const renderAmbientFrame = (
    ctx: CanvasRenderingContext2D,
    state: AmbientBackdropState,
    phaseMs: number,
): void => {
    const w = AMBIENT_CANVAS_WIDTH;
    const h = AMBIENT_CANVAS_HEIGHT;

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
        ctx.globalAlpha = artAlpha;
        if (!state.basePreblurred) {
            ctx.filter = unblurredFilter;
        }
        drawCoverImage(ctx, state.baseImage, w, h, state.basePreblurred ? 1.06 : 1.25);
        ctx.restore();
    }
    if (state.incomingImage && state.crossfadeProgress > 0) {
        ctx.save();
        ctx.globalAlpha = artAlpha * Math.min(1, Math.max(0, state.crossfadeProgress));
        if (!state.incomingPreblurred) {
            ctx.filter = unblurredFilter;
        }
        drawCoverImage(ctx, state.incomingImage, w, h, state.incomingPreblurred ? 1.06 : 1.25);
        ctx.restore();
    }

    const sprites = getOrbSprites(state.accent, state.colorScheme);
    if (sprites) {
        const tA = 0.5 - 0.5 * Math.cos((phaseMs / 20_000) * Math.PI);
        const tB = 0.5 - 0.5 * Math.cos((phaseMs / 24_000) * Math.PI);
        const tC = 0.5 - 0.5 * Math.cos((phaseMs / 28_000) * Math.PI);

        drawOrb(
            ctx,
            sprites.primary,
            w * (-0.04 + 0.14 * tA),
            h * (-0.06 + 0.2 * tA),
            w * (0.34 + 0.04 * tA),
            0.22,
        );
        drawOrb(
            ctx,
            sprites.secondary,
            w * (1.06 - 0.18 * tB),
            h * (0.22 + 0.12 * tB),
            w * (0.32 - 0.03 * tB),
            0.14,
        );
        drawOrb(
            ctx,
            sprites.tertiary,
            w * (0.28 + 0.12 * tC),
            h * (1.12 - 0.22 * tC),
            w * (0.3 + 0.04 * tC),
            0.12,
        );
    }

    if (state.colorScheme === 'light') {
        ctx.fillStyle = state.fullscreen
            ? 'rgba(248, 250, 252, 0.66)'
            : 'rgba(248, 250, 252, 0.60)';
    } else {
        ctx.fillStyle = state.fullscreen ? 'rgba(8, 10, 16, 0.64)' : 'rgba(14, 16, 20, 0.56)';
    }
    ctx.fillRect(0, 0, w, h);
};

/**
 * Single 160x90 2D canvas ambient backdrop renderer paced at 10 FPS (30 FPS during
 * 0.95s cover crossfades) and 0 FPS when paused/unfocused/hidden.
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
            if (state.paused) {
                clearTimer();
            } else {
                scheduleNext();
            }
        },
    };
};
