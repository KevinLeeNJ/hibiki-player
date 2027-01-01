import {
    COVER_SAMPLE_SIZE,
    extractDominantColorFromPixels,
    type ExtractedCoverColor,
} from './cover-color-extractor';

// A single worker processes samples in posting order. Keep image loading and caching on the page.
let worker: null | undefined | Worker;
const pending: Array<(color?: ExtractedCoverColor) => void> = [];

export async function requestCoverColor(data: Uint8ClampedArray): Promise<ExtractedCoverColor> {
    if (worker === undefined) worker = createColorWorker();
    const active = worker;
    if (active) {
        const result = await new Promise<ExtractedCoverColor | undefined>((resolve) => {
            active.postMessage(data);
            pending.push(resolve);
        });
        if (result) return result;
    }
    // Some embedded browsers disallow worker scripts on a custom protocol.
    if (typeof requestIdleCallback === 'function') {
        await new Promise<void>((resolve) => requestIdleCallback(() => resolve()));
    }
    return extractDominantColorFromPixels(data);
}

function createColorWorker() {
    if (typeof Worker === 'undefined') return null;
    try {
        const instance = new Worker(new URL('./cover-color.worker.ts', import.meta.url), {
            type: 'module',
        });
        instance.onmessage = ({ data }: MessageEvent<ExtractedCoverColor>) =>
            pending.shift()?.(data);
        instance.onerror = () => {
            worker = null;
            instance.terminate();
            for (const resolve of pending.splice(0)) resolve();
        };
        return instance;
    } catch (error) {
        if (error instanceof DOMException && error.name === 'SecurityError') return null;
        throw error;
    }
}

let sharedCanvas: HTMLCanvasElement | null = null;
let sharedCtx: CanvasRenderingContext2D | null = null;

const getSampleContext = (width: number, height: number): CanvasRenderingContext2D => {
    if (!sharedCanvas) {
        sharedCanvas = document.createElement('canvas');
    }
    sharedCanvas.width = width;
    sharedCanvas.height = height;

    if (!sharedCtx) {
        sharedCtx = sharedCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (!sharedCtx) {
        throw new Error('Failed to create 2D canvas context for cover color extraction');
    }
    return sharedCtx;
};

const loadImage = (src: string): Promise<HTMLImageElement> =>
    new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.decoding = 'async';
        img.onload = () => resolve(img);
        img.onerror = () =>
            reject(new Error(`Failed to load cover image for color extraction: ${src}`));
        img.src = src;
    });

export const extractCoverColorFromUrl = async (src: string): Promise<ExtractedCoverColor> => {
    const img = await loadImage(src);
    const naturalWidth = img.naturalWidth || img.width || 1;
    const naturalHeight = img.naturalHeight || img.height || 1;
    const scale = Math.min(1, COVER_SAMPLE_SIZE / Math.max(naturalWidth, naturalHeight));
    const width = Math.max(1, Math.round(naturalWidth * scale));
    const height = Math.max(1, Math.round(naturalHeight * scale));

    const ctx = getSampleContext(width, height);
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const { data } = ctx.getImageData(0, 0, width, height);
    return requestCoverColor(data);
};
