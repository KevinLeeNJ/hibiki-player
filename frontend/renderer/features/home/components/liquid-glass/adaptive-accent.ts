import {
    argbFromRgb,
    blueFromArgb,
    greenFromArgb,
    Hct,
    hexFromArgb,
    redFromArgb,
} from '@material/material-color-utilities';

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
const MIN_ACCENT_CHROMA = 10;
const MAX_DARK_CHROMA = 56;
const MAX_LIGHT_CHROMA = 60;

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

const argbToRgbTuple = (argb: number): RgbTuple => [
    redFromArgb(argb),
    greenFromArgb(argb),
    blueFromArgb(argb),
];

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

const DARK_PRIMARY_RGB = parseHexColor(DARK_PRIMARY_REF)!;
const DARK_BRIGHT_FROST_RGB = parseHexColor(DARK_BRIGHT_FROST_REF)!;
const LIGHT_PRIMARY_RGB = parseHexColor(LIGHT_PRIMARY_REF)!;

const isTooWhiteForDarkMode = (hct: Hct): boolean =>
    hct.chroma < MIN_ACCENT_CHROMA || hct.tone > 88;

const isTooBlackForLightMode = (hct: Hct): boolean =>
    hct.chroma < MIN_ACCENT_CHROMA || hct.tone < 24;

const MIN_FALLBACK_LIGHT_CHROMA = 36;
const MIN_FALLBACK_DARK_CHROMA = 30;

const deriveDarkAccent = (hct: Hct, secondaryHct?: Hct): string => {
    const usedSecondary = Boolean(
        isTooWhiteForDarkMode(hct) &&
            secondaryHct &&
            secondaryHct.chroma >= MIN_ACCENT_CHROMA,
    );
    const candidate = usedSecondary ? secondaryHct! : hct;
    if (candidate.chroma < MIN_ACCENT_CHROMA) {
        return DEFAULT_DARK_ACCENT;
    }

    const chroma = clamp(
        usedSecondary ? Math.max(candidate.chroma, MIN_FALLBACK_DARK_CHROMA) : candidate.chroma,
        MIN_ACCENT_CHROMA,
        MAX_DARK_CHROMA,
    );
    let tone = clamp(Math.max(candidate.tone, 76), 76, 94);
    let argb = Hct.from(candidate.hue, chroma, tone).toInt();
    let rgb = argbToRgbTuple(argb);

    while (
        tone < 96 &&
        (getContrastRatio(rgb, DARK_PRIMARY_RGB) < MIN_CONTRAST_RATIO ||
            getContrastRatio(rgb, DARK_BRIGHT_FROST_RGB) < MIN_BRIGHT_FROST_CONTRAST)
    ) {
        tone = Math.min(96, tone + 2);
        argb = Hct.from(candidate.hue, chroma, tone).toInt();
        rgb = argbToRgbTuple(argb);
    }

    return hexFromArgb(argb);
};

const deriveLightAccent = (hct: Hct, secondaryHct?: Hct): string => {
    const usedSecondary = Boolean(
        isTooBlackForLightMode(hct) &&
            secondaryHct &&
            secondaryHct.chroma >= MIN_ACCENT_CHROMA,
    );
    const candidate = usedSecondary ? secondaryHct! : hct;
    if (candidate.chroma < MIN_ACCENT_CHROMA) {
        return DEFAULT_LIGHT_ACCENT;
    }

    const chroma = clamp(
        usedSecondary ? Math.max(candidate.chroma, MIN_FALLBACK_LIGHT_CHROMA) : candidate.chroma,
        MIN_ACCENT_CHROMA,
        MAX_LIGHT_CHROMA,
    );
    const initialTone = usedSecondary
        ? clamp(candidate.tone, 34, 44)
        : clamp(Math.min(candidate.tone, 42), 18, 42);
    let tone = initialTone;
    let argb = Hct.from(candidate.hue, chroma, tone).toInt();
    let rgb = argbToRgbTuple(argb);

    while (tone > 15 && getContrastRatio(rgb, LIGHT_PRIMARY_RGB) < MIN_CONTRAST_RATIO) {
        tone = Math.max(15, tone - 2);
        argb = Hct.from(candidate.hue, chroma, tone).toInt();
        rgb = argbToRgbTuple(argb);
    }

    return hexFromArgb(argb);
};

const MAX_ACCENT_CACHE_SIZE = 200;
const adaptiveAccentCache = new Map<string, AdaptiveAccentPair>();

/**
 * Derives separate contrast-safe accent colors for dark and light modes in HCT space
 * without artificially boosting muted cover chroma or shifting hue.
 */
export const deriveAdaptiveAccents = (
    sourceColor: null | string | undefined,
    secondarySourceColor?: null | string,
): AdaptiveAccentPair => {
    const primaryKey = sourceColor?.trim() || '';
    const secondaryKey = secondarySourceColor?.trim() || '';
    const cacheKey = primaryKey ? `${primaryKey}|${secondaryKey}` : '';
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

    const secondaryRgb = parseColorToRgb(secondarySourceColor);
    const secondaryHct = secondaryRgb
        ? Hct.fromInt(argbFromRgb(secondaryRgb[0], secondaryRgb[1], secondaryRgb[2]))
        : undefined;
    const hct = Hct.fromInt(argbFromRgb(rgb[0], rgb[1], rgb[2]));
    const derived: AdaptiveAccentPair = {
        dark: deriveDarkAccent(hct, secondaryHct),
        light: deriveLightAccent(hct, secondaryHct),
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
