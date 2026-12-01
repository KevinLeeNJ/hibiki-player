const PREBLUR_CANVAS_SIZE = 128;
const PREBLUR_OVERSCAN_PX = 16;
const MAX_PREBLUR_CACHE_SIZE = 12;
const GRAIN_TILE_SIZE = 64;

export type PreblurColorScheme = 'dark' | 'light';

const preblurCache = new Map<string, string>();
const inFlightRequests = new Map<string, Promise<null | string>>();
let cachedGrainCanvas: HTMLCanvasElement | null | undefined;

const getCacheKey = (src: string, scheme: PreblurColorScheme): string => `${scheme}:${src}`;

const setCachedPreblur = (key: string, dataUrl: string): void => {
    if (preblurCache.has(key)) {
        preblurCache.delete(key);
    } else if (preblurCache.size >= MAX_PREBLUR_CACHE_SIZE) {
        const oldestKey = preblurCache.keys().next().value;
        if (oldestKey !== undefined) {
            preblurCache.delete(oldestKey);
        }
    }
    preblurCache.set(key, dataUrl);
};

export const clearPreblurArtworkCache = (): void => {
    preblurCache.clear();
    inFlightRequests.clear();
};

const getGrainCanvas = (): HTMLCanvasElement | null => {
    if (cachedGrainCanvas !== undefined) {
        return cachedGrainCanvas;
    }
    if (typeof document === 'undefined') {
        cachedGrainCanvas = null;
        return null;
    }
    const tile = document.createElement('canvas');
    tile.width = GRAIN_TILE_SIZE;
    tile.height = GRAIN_TILE_SIZE;
    const tctx = tile.getContext('2d');
    if (!tctx || typeof tctx.createImageData !== 'function') {
        cachedGrainCanvas = null;
        return null;
    }
    const imgData = tctx.createImageData(GRAIN_TILE_SIZE, GRAIN_TILE_SIZE);
    const data = imgData.data;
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
    tctx.putImageData(imgData, 0, 0);
    cachedGrainCanvas = tile;
    return tile;
};

const renderBlurredDataUrl = (img: HTMLImageElement, scheme: PreblurColorScheme): null | string => {
    const canvas = document.createElement('canvas');
    canvas.width = PREBLUR_CANVAS_SIZE;
    canvas.height = PREBLUR_CANVAS_SIZE;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
        return null;
    }

    ctx.filter =
        scheme === 'light'
            ? 'blur(14px) saturate(180%) brightness(1.06)'
            : 'blur(14px) saturate(185%) brightness(0.84)';

    const drawSize = PREBLUR_CANVAS_SIZE + PREBLUR_OVERSCAN_PX * 2;
    ctx.drawImage(img, -PREBLUR_OVERSCAN_PX, -PREBLUR_OVERSCAN_PX, drawSize, drawSize);

    // Bake subtle monochrome anti-banding dither directly into the 128x128 texture so no
    // separate full-viewport `.backdrop-noise` compositing layer is needed.
    const grain = getGrainCanvas();
    if (grain) {
        ctx.save?.();
        ctx.filter = 'none';
        ctx.globalAlpha = scheme === 'light' ? 0.012 : 0.016;
        for (let y = 0; y < PREBLUR_CANVAS_SIZE; y += GRAIN_TILE_SIZE) {
            for (let x = 0; x < PREBLUR_CANVAS_SIZE; x += GRAIN_TILE_SIZE) {
                ctx.drawImage(grain, x, y);
            }
        }
        ctx.restore?.();
    }

    try {
        return canvas.toDataURL('image/png');
    } catch {
        return null;
    }
};

/**
 * Downscales and pre-blurs album artwork onto a 128x128 offscreen canvas with baked
 * anti-banding grain so LiquidGlassBackdrop renders without live GPU blur passes.
 */
export const preblurArtwork = (src: string, scheme: PreblurColorScheme): Promise<null | string> => {
    if (!src || typeof document === 'undefined' || typeof Image === 'undefined') {
        return Promise.resolve(null);
    }

    const key = getCacheKey(src, scheme);
    const cached = preblurCache.get(key);
    if (cached !== undefined) {
        preblurCache.delete(key);
        preblurCache.set(key, cached);
        return Promise.resolve(cached);
    }

    const existing = inFlightRequests.get(key);
    if (existing) {
        return existing;
    }

    const request = new Promise<null | string>((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';

        img.onload = () => {
            const dataUrl = renderBlurredDataUrl(img, scheme);
            if (dataUrl) {
                setCachedPreblur(key, dataUrl);
            }
            resolve(dataUrl);
        };

        img.onerror = () => {
            resolve(null);
        };

        img.src = src;
    }).finally(() => {
        inFlightRequests.delete(key);
    });

    inFlightRequests.set(key, request);
    return request;
};
