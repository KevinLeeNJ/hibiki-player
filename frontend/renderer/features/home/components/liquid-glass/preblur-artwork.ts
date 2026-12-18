const PREBLUR_CANVAS_SIZE = 128;
const PREBLUR_OVERSCAN_PX = 16;
const MAX_PREBLUR_CACHE_SIZE = 12;
const GRAIN_TILE_SIZE = 64;
const FALLBACK_BLUR_RADIUS = 12;
const FALLBACK_BLUR_PASSES = 3;

export type PreblurColorScheme = 'dark' | 'light';

const preblurCache = new Map<string, string>();
const inFlightRequests = new Map<string, Promise<null | string>>();
let cachedGrainCanvas: HTMLCanvasElement | null | undefined;
let cachedCanvasFilterSupport: boolean | undefined;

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
    cachedCanvasFilterSupport = undefined;
};

/**
 * Probes whether 2D canvas `ctx.filter = 'blur(...)'` actually blurs pixels.
 * WebKit (macOS WKWebView) silently ignores 2D canvas `ctx.filter`, so we fall
 * back to a fast separable pixel blur + saturation/brightness pass there.
 */
const supportsCanvas2dBlurFilter = (): boolean => {
    if (cachedCanvasFilterSupport !== undefined) {
        return cachedCanvasFilterSupport;
    }
    if (typeof document === 'undefined') {
        cachedCanvasFilterSupport = true;
        return true;
    }
    try {
        const probe = document.createElement('canvas');
        probe.width = 9;
        probe.height = 9;
        const pctx = probe.getContext('2d');
        if (
            !pctx ||
            typeof pctx.getImageData !== 'function' ||
            typeof pctx.fillRect !== 'function'
        ) {
            cachedCanvasFilterSupport = true;
            return true;
        }
        pctx.filter = 'blur(2px)';
        pctx.fillStyle = '#ffffff';
        pctx.fillRect(4, 4, 1, 1);
        const neighbor = pctx.getImageData(2, 4, 1, 1).data;
        cachedCanvasFilterSupport = neighbor[3] > 0;
    } catch {
        cachedCanvasFilterSupport = true;
    }
    return cachedCanvasFilterSupport;
};

const clampByte = (value: number): number => (value < 0 ? 0 : value > 255 ? 255 : value);

/**
 * Fast 3-pass separable box blur (approximates Gaussian sigma ~14px on 128x128)
 * followed by saturation and brightness adjustment for engines without `ctx.filter`.
 */
export const blurAndToneImageData = (
    data: Uint8ClampedArray,
    width: number,
    height: number,
    scheme: PreblurColorScheme,
): void => {
    const temp = new Uint8ClampedArray(data.length);
    const radius = FALLBACK_BLUR_RADIUS;
    const windowSize = radius * 2 + 1;

    for (let pass = 0; pass < FALLBACK_BLUR_PASSES; pass += 1) {
        // Horizontal pass: data -> temp
        for (let y = 0; y < height; y += 1) {
            const row = y * width;
            let rSum = 0;
            let gSum = 0;
            let bSum = 0;
            let aSum = 0;

            for (let k = -radius; k <= radius; k += 1) {
                const x = Math.min(width - 1, Math.max(0, k));
                const idx = (row + x) * 4;
                rSum += data[idx];
                gSum += data[idx + 1];
                bSum += data[idx + 2];
                aSum += data[idx + 3];
            }

            for (let x = 0; x < width; x += 1) {
                const outIdx = (row + x) * 4;
                temp[outIdx] = rSum / windowSize;
                temp[outIdx + 1] = gSum / windowSize;
                temp[outIdx + 2] = bSum / windowSize;
                temp[outIdx + 3] = aSum / windowSize;

                const removeX = Math.max(0, x - radius);
                const addX = Math.min(width - 1, x + radius + 1);
                const rIdx = (row + removeX) * 4;
                const aIdx = (row + addX) * 4;
                rSum += data[aIdx] - data[rIdx];
                gSum += data[aIdx + 1] - data[rIdx + 1];
                bSum += data[aIdx + 2] - data[rIdx + 2];
                aSum += data[aIdx + 3] - data[rIdx + 3];
            }
        }

        // Vertical pass: temp -> data
        for (let x = 0; x < width; x += 1) {
            let rSum = 0;
            let gSum = 0;
            let bSum = 0;
            let aSum = 0;

            for (let k = -radius; k <= radius; k += 1) {
                const y = Math.min(height - 1, Math.max(0, k));
                const idx = (y * width + x) * 4;
                rSum += temp[idx];
                gSum += temp[idx + 1];
                bSum += temp[idx + 2];
                aSum += temp[idx + 3];
            }

            for (let y = 0; y < height; y += 1) {
                const outIdx = (y * width + x) * 4;
                data[outIdx] = rSum / windowSize;
                data[outIdx + 1] = gSum / windowSize;
                data[outIdx + 2] = bSum / windowSize;
                data[outIdx + 3] = aSum / windowSize;

                const removeY = Math.max(0, y - radius);
                const addY = Math.min(height - 1, y + radius + 1);
                const rIdx = (removeY * width + x) * 4;
                const aIdx = (addY * width + x) * 4;
                rSum += temp[aIdx] - temp[rIdx];
                gSum += temp[aIdx + 1] - temp[rIdx + 1];
                bSum += temp[aIdx + 2] - temp[rIdx + 2];
                aSum += temp[aIdx + 3] - temp[rIdx + 3];
            }
        }
    }

    const saturation = scheme === 'light' ? 1.7 : 1.85;
    const brightness = scheme === 'light' ? 1.18 : 0.84;
    for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        data[i] = clampByte((lum + (r - lum) * saturation) * brightness);
        data[i + 1] = clampByte((lum + (g - lum) * saturation) * brightness);
        data[i + 2] = clampByte((lum + (b - lum) * saturation) * brightness);
    }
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

    const useNativeFilter = supportsCanvas2dBlurFilter();
    if (useNativeFilter) {
        ctx.filter =
            scheme === 'light'
                ? 'blur(14px) saturate(170%) brightness(1.18)'
                : 'blur(14px) saturate(185%) brightness(0.84)';
    }

    const drawSize = PREBLUR_CANVAS_SIZE + PREBLUR_OVERSCAN_PX * 2;
    ctx.drawImage(img, -PREBLUR_OVERSCAN_PX, -PREBLUR_OVERSCAN_PX, drawSize, drawSize);

    if (
        !useNativeFilter &&
        typeof ctx.getImageData === 'function' &&
        typeof ctx.putImageData === 'function'
    ) {
        try {
            const frame = ctx.getImageData(0, 0, PREBLUR_CANVAS_SIZE, PREBLUR_CANVAS_SIZE);
            blurAndToneImageData(frame.data, PREBLUR_CANVAS_SIZE, PREBLUR_CANVAS_SIZE, scheme);
            ctx.putImageData(frame, 0, 0);
        } catch {
            // Tainted canvas fallback: keep drawn image rather than failing
        }
    }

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
