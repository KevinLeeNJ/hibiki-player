import {
    argbFromRgb,
    blueFromArgb,
    greenFromArgb,
    Hct,
    hexFromArgb,
    QuantizerCelebi,
    redFromArgb,
} from '@material/material-color-utilities';

export interface ExtractedCoverColor {
    background: string;
    hex: string;
    isDark: boolean;
    isLight: boolean;
    secondaryHex?: string;
}

export const COVER_SAMPLE_SIZE = 48;

const MAX_QUANTIZED_COLORS = 64;
const MIN_OPAQUE_ALPHA = 128;
const MIN_EXCITED_PROPORTION = 0.05;
const MIN_CHROMATIC_CHROMA = 12;
const MIN_CHROMATIC_TONE = 8;
const MAX_CHROMATIC_TONE = 96;
const HUE_WINDOW_HALF_WIDTH = 15;
const WEIGHT_PROPORTION = 0.7;
const WEIGHT_CHROMA = 0.3;
const CHROMA_SCORE_CAP = 72;

const NEUTRAL_FALLBACK: ExtractedCoverColor = {
    background: 'rgb(128, 128, 128)',
    hex: '#808080',
    isDark: false,
    isLight: true,
};

interface QuantizedEntry {
    argb: number;
    count: number;
    hct: Hct;
}

const formatExtractedColor = (argb: number, hct: Hct): ExtractedCoverColor => {
    const r = redFromArgb(argb);
    const g = greenFromArgb(argb);
    const b = blueFromArgb(argb);
    const isDark = hct.tone < 50;
    return {
        background: `rgb(${r}, ${g}, ${b})`,
        hex: hexFromArgb(argb),
        isDark,
        isLight: !isDark,
    };
};

const buildHuePopulation = (entries: QuantizedEntry[], totalPixels: number): Float64Array => {
    const huePopulation = new Float64Array(360);
    for (const entry of entries) {
        const bucket = ((Math.round(entry.hct.hue) % 360) + 360) % 360;
        huePopulation[bucket] += entry.count / totalPixels;
    }
    return huePopulation;
};

const computeExcitedProportion = (hue: number, huePopulation: Float64Array): number => {
    const center = ((Math.round(hue) % 360) + 360) % 360;
    let sum = 0;
    for (let offset = -HUE_WINDOW_HALF_WIDTH; offset <= HUE_WINDOW_HALF_WIDTH; offset += 1) {
        const idx = (center + offset + 360) % 360;
        sum += huePopulation[idx];
    }
    return sum;
};

const pickBestChromaticEntry = (
    entries: QuantizedEntry[],
    huePopulation: Float64Array,
): null | QuantizedEntry => {
    let bestEntry: null | QuantizedEntry = null;
    let bestScore = -1;

    for (const entry of entries) {
        const { chroma, hue, tone } = entry.hct;
        if (
            chroma < MIN_CHROMATIC_CHROMA ||
            tone < MIN_CHROMATIC_TONE ||
            tone > MAX_CHROMATIC_TONE
        ) {
            continue;
        }

        const excitedProportion = computeExcitedProportion(hue, huePopulation);
        if (excitedProportion < MIN_EXCITED_PROPORTION) {
            continue;
        }

        const proportionScore = excitedProportion * 100 * WEIGHT_PROPORTION;
        const chromaScore =
            (Math.min(chroma, CHROMA_SCORE_CAP) / CHROMA_SCORE_CAP) * 100 * WEIGHT_CHROMA;
        const score = proportionScore + chromaScore;

        if (score > bestScore) {
            bestScore = score;
            bestEntry = entry;
        }
    }

    return bestEntry;
};

const MIN_SECONDARY_HUE_DIFF = 25;
const MIN_SECONDARY_AREA_FLOOR = 0.008;
const MIN_WEAK_PRIMARY_SECONDARY_AREA_FLOOR = 0.002;
const MIN_RAW_ACCENT_CHROMA = 18;
const WEAK_PRIMARY_CHROMA_WEIGHT = 0.7;
const WEAK_PRIMARY_AREA_WEIGHT = 0.3;

const circularHueDistance = (a: number, b: number): number => {
    const diff = Math.abs(a - b) % 360;
    return diff > 180 ? 360 - diff : diff;
};

const pickBestChromaticRawPixel = (pixels: number[]): null | number => {
    let bestArgb: null | number = null;
    let bestChroma = MIN_RAW_ACCENT_CHROMA;

    for (let i = 0; i < pixels.length; i += 1) {
        const argb = pixels[i];
        const hct = Hct.fromInt(argb);
        if (hct.tone < 10 || hct.tone > 92) continue;
        if (hct.chroma > bestChroma) {
            bestChroma = hct.chroma;
            bestArgb = argb;
        }
    }

    return bestArgb;
};

const pickSecondaryChromaticEntry = (
    entries: QuantizedEntry[],
    huePopulation: Float64Array,
    primary: QuantizedEntry,
): null | QuantizedEntry => {
    let bestEntry: null | QuantizedEntry = null;
    let bestScore = -1;
    const primaryIsWeak =
        primary.hct.chroma < MIN_CHROMATIC_CHROMA || primary.hct.tone < 24 || primary.hct.tone > 88;
    const minArea = primaryIsWeak
        ? MIN_WEAK_PRIMARY_SECONDARY_AREA_FLOOR
        : MIN_SECONDARY_AREA_FLOOR;
    const minTone = primaryIsWeak ? 8 : 16;
    const maxTone = primaryIsWeak ? 92 : 90;
    const areaWeight = primaryIsWeak ? WEAK_PRIMARY_AREA_WEIGHT : WEIGHT_PROPORTION;
    const chromaWeight = primaryIsWeak ? WEAK_PRIMARY_CHROMA_WEIGHT : WEIGHT_CHROMA;

    for (const entry of entries) {
        if (entry.argb === primary.argb) continue;
        const { chroma, hue, tone } = entry.hct;
        if (chroma < MIN_CHROMATIC_CHROMA || tone < minTone || tone > maxTone) {
            continue;
        }
        if (!primaryIsWeak && circularHueDistance(hue, primary.hct.hue) < MIN_SECONDARY_HUE_DIFF) {
            continue;
        }

        const excitedProportion = computeExcitedProportion(hue, huePopulation);
        if (excitedProportion < minArea) {
            continue;
        }

        const proportionScore = excitedProportion * 100 * areaWeight;
        const chromaScore =
            (Math.min(chroma, CHROMA_SCORE_CAP) / CHROMA_SCORE_CAP) * 100 * chromaWeight;
        const score = proportionScore + chromaScore;
        if (score > bestScore) {
            bestScore = score;
            bestEntry = entry;
        }
    }

    return bestEntry;
};

const pickLargestEntry = (entries: QuantizedEntry[]): QuantizedEntry => {
    let largest = entries[0];
    for (let i = 1; i < entries.length; i += 1) {
        if (entries[i].count > largest.count) {
            largest = entries[i];
        }
    }
    return largest;
};

/**
 * Extracts a cover's dominant color using Material Color Utilities' Celebi quantizer
 * and HCT perceptual scoring (70% area dominance + 30% chroma bonus with a 5% area floor).
 */
export const extractDominantColorFromPixels = (rgba: Uint8ClampedArray): ExtractedCoverColor => {
    const pixels: number[] = [];
    for (let i = 0; i + 3 < rgba.length; i += 4) {
        if (rgba[i + 3] >= MIN_OPAQUE_ALPHA) {
            pixels.push(argbFromRgb(rgba[i], rgba[i + 1], rgba[i + 2]));
        }
    }

    if (pixels.length === 0) {
        return NEUTRAL_FALLBACK;
    }

    const quantized = QuantizerCelebi.quantize(pixels, MAX_QUANTIZED_COLORS);
    const entries: QuantizedEntry[] = [];
    let totalPixels = 0;

    for (const [argb, count] of quantized.entries()) {
        entries.push({ argb, count, hct: Hct.fromInt(argb) });
        totalPixels += count;
    }

    if (entries.length === 0 || totalPixels === 0) {
        return NEUTRAL_FALLBACK;
    }

    const huePopulation = buildHuePopulation(entries, totalPixels);
    const winner = pickBestChromaticEntry(entries, huePopulation) ?? pickLargestEntry(entries);
    const winnerIsWeak =
        winner.hct.chroma < MIN_CHROMATIC_CHROMA || winner.hct.tone < 24 || winner.hct.tone > 88;
    const secondary = pickSecondaryChromaticEntry(entries, huePopulation, winner);
    const fallbackRawArgb = !secondary && winnerIsWeak ? pickBestChromaticRawPixel(pixels) : null;
    const secondaryHex = secondary
        ? hexFromArgb(secondary.argb)
        : fallbackRawArgb !== null
          ? hexFromArgb(fallbackRawArgb)
          : undefined;
    const formatted = formatExtractedColor(winner.argb, winner.hct);
    return secondaryHex ? { ...formatted, secondaryHex } : formatted;
};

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
    return extractDominantColorFromPixels(data);
};
