const PREBLUR_CANVAS_SIZE = 128;
const PREBLUR_OVERSCAN_PX = 16;
const MAX_PREBLUR_CACHE_SIZE = 12;

export type PreblurColorScheme = 'dark' | 'light';

const preblurCache = new Map<string, string>();
const inFlightRequests = new Map<string, Promise<null | string>>();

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

    try {
        return canvas.toDataURL('image/png');
    } catch {
        return null;
    }
};

/**
 * Downscales and pre-blurs album artwork onto a 128x128 offscreen canvas so
 * the full-viewport LiquidGlassBackdrop can render without live GPU blur passes.
 * Returns null on CORS taint, load error, or missing 2D canvas support.
 */
export const preblurArtwork = (src: string, scheme: PreblurColorScheme): Promise<null | string> => {
    if (!src || typeof document === 'undefined' || typeof Image === 'undefined') {
        return Promise.resolve(null);
    }

    const key = getCacheKey(src, scheme);
    const cached = preblurCache.get(key);
    if (cached !== undefined) {
        // Refresh LRU position on hit.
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
