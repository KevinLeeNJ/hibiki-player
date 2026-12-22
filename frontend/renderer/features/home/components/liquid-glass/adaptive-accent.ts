export interface AdaptiveAccentPair {
    dark: string;
    light: string;
}

const DEFAULT_DARK_ACCENT = '#cbd5e1';
const DEFAULT_LIGHT_ACCENT = '#1e293b';

// Representative frosted-canvas backgrounds for contrast checks.
// Dark checks both typical dark glass and brightened grey-blue frosted sidebars.
const DARK_PRIMARY_REF = '#2d3340';
const DARK_BRIGHT_FROST_REF = '#5e6675';
const LIGHT_PRIMARY_REF = '#dfe5ec';

const MIN_CONTRAST_RATIO = 4.5;
const MIN_BRIGHT_FROST_CONTRAST = 3.2;

type HslTuple = [number, number, number];
type RgbTuple = [number, number, number];

const clamp = (value: number, min: number, max: number): number =>
    Math.min(max, Math.max(min, value));

const parseHexColor = (input: string): null | RgbTuple => {
    const hex = input.slice(1).trim();
    if (hex.length === 3 || hex.length === 4) {
        const r = Number.parseInt(hex[0] + hex[0], 16);
        const g = Number.parseInt(hex[1] + hex[1], 16);
        const b = Number.parseInt(hex[2] + hex[2], 16);
        return [r, g, b];
    }
    if (hex.length === 6 || hex.length === 8) {
        const r = Number.parseInt(hex.slice(0, 2), 16);
        const g = Number.parseInt(hex.slice(2, 4), 16);
        const b = Number.parseInt(hex.slice(4, 6), 16);
        return [r, g, b];
    }
    return null;
};

const parseRgbColor = (input: string): null | RgbTuple => {
    const match = input.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
    if (!match) return null;
    return [
        clamp(Math.round(Number(match[1])), 0, 255),
        clamp(Math.round(Number(match[2])), 0, 255),
        clamp(Math.round(Number(match[3])), 0, 255),
    ];
};

export const parseColorToRgb = (input: null | string | undefined): null | RgbTuple => {
    if (!input) return null;
    const trimmed = input.trim();
    if (trimmed.startsWith('#')) {
        const parsed = parseHexColor(trimmed);
        return parsed && parsed.every((n) => Number.isFinite(n)) ? parsed : null;
    }
    if (trimmed.toLowerCase().startsWith('rgb')) {
        const parsed = parseRgbColor(trimmed);
        return parsed && parsed.every((n) => Number.isFinite(n)) ? parsed : null;
    }
    return null;
};

const rgbToHex = ([r, g, b]: RgbTuple): string => {
    const toHex = (value: number) => clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0');
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
};

const rgbToHsl = ([r, g, b]: RgbTuple): HslTuple => {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const l = (max + min) / 2;
    const delta = max - min;

    if (delta === 0) {
        return [0, 0, l];
    }

    const s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
    let h = 0;
    if (max === rn) {
        h = (gn - bn) / delta + (gn < bn ? 6 : 0);
    } else if (max === gn) {
        h = (bn - rn) / delta + 2;
    } else {
        h = (rn - gn) / delta + 4;
    }

    return [h * 60, s, l];
};

const hueToRgb = (p: number, q: number, t: number): number => {
    let tn = t;
    if (tn < 0) tn += 1;
    if (tn > 1) tn -= 1;
    if (tn < 1 / 6) return p + (q - p) * 6 * tn;
    if (tn < 1 / 2) return q;
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
    return p;
};

const hslToRgb = ([h, s, l]: HslTuple): RgbTuple => {
    if (s === 0) {
        const grey = Math.round(l * 255);
        return [grey, grey, grey];
    }

    const hn = (((h % 360) + 360) % 360) / 360;
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;

    return [
        Math.round(hueToRgb(p, q, hn + 1 / 3) * 255),
        Math.round(hueToRgb(p, q, hn) * 255),
        Math.round(hueToRgb(p, q, hn - 1 / 3) * 255),
    ];
};

const channelToLinear = (value: number): number => {
    const srgb = value / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
};

export const getRelativeLuminance = (rgb: RgbTuple): number => {
    const [r, g, b] = rgb.map(channelToLinear);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export const getContrastRatio = (first: RgbTuple, second: RgbTuple): number => {
    const l1 = getRelativeLuminance(first);
    const l2 = getRelativeLuminance(second);
    const lighter = Math.max(l1, l2);
    const darker = Math.min(l1, l2);
    return (lighter + 0.05) / (darker + 0.05);
};

const deriveDarkAccent = (h: number, s: number): string => {
    if (s < 0.1) {
        return DEFAULT_DARK_ACCENT;
    }

    const darkRef = parseHexColor(DARK_PRIMARY_REF)!;
    const frostRef = parseHexColor(DARK_BRIGHT_FROST_REF)!;
    const sat = clamp(s, 0.45, 0.78);
    let lightness = 0.78;
    let rgb = hslToRgb([h, sat, lightness]);

    while (
        lightness < 0.94 &&
        (getContrastRatio(rgb, darkRef) < MIN_CONTRAST_RATIO ||
            getContrastRatio(rgb, frostRef) < MIN_BRIGHT_FROST_CONTRAST)
    ) {
        lightness = Math.min(0.94, lightness + 0.02);
        rgb = hslToRgb([h, sat, lightness]);
    }

    return rgbToHex(rgb);
};

const deriveLightAccent = (h: number, s: number): string => {
    if (s < 0.1) {
        return DEFAULT_LIGHT_ACCENT;
    }

    const lightRef = parseHexColor(LIGHT_PRIMARY_REF)!;
    const sat = clamp(s, 0.45, 0.82);
    let lightness = 0.36;
    let rgb = hslToRgb([h, sat, lightness]);

    while (lightness > 0.16 && getContrastRatio(rgb, lightRef) < MIN_CONTRAST_RATIO) {
        lightness = Math.max(0.16, lightness - 0.02);
        rgb = hslToRgb([h, sat, lightness]);
    }

    return rgbToHex(rgb);
};

const MAX_ACCENT_CACHE_SIZE = 200;
const adaptiveAccentCache = new Map<string, AdaptiveAccentPair>();

/**
 * Derives separate contrast-safe accent colors for dark and light modes from an
 * extracted album cover color, preventing dark-on-dark and washed-out light accents.
 */
export const deriveAdaptiveAccents = (
    sourceColor: null | string | undefined,
): AdaptiveAccentPair => {
    const cacheKey = sourceColor?.trim() || '';
    if (cacheKey) {
        const cached = adaptiveAccentCache.get(cacheKey);
        if (cached) {
            adaptiveAccentCache.delete(cacheKey);
            adaptiveAccentCache.set(cacheKey, cached);
            return cached;
        }
    }

    const rgb = parseColorToRgb(sourceColor);
    if (!rgb) {
        return { dark: DEFAULT_DARK_ACCENT, light: DEFAULT_LIGHT_ACCENT };
    }

    const [h, s] = rgbToHsl(rgb);
    const derived: AdaptiveAccentPair = {
        dark: deriveDarkAccent(h, s),
        light: deriveLightAccent(h, s),
    };

    if (cacheKey) {
        if (adaptiveAccentCache.size >= MAX_ACCENT_CACHE_SIZE) {
            const oldestKey = adaptiveAccentCache.keys().next().value;
            if (oldestKey !== undefined) {
                adaptiveAccentCache.delete(oldestKey);
            }
        }
        adaptiveAccentCache.set(cacheKey, derived);
    }

    return derived;
};
