import {
    argbFromRgb,
    blueFromArgb,
    greenFromArgb,
    Hct,
    hexFromArgb,
    lstarFromY,
    redFromArgb,
} from '@material/material-color-utilities';

import { BoundedCache } from '/@/shared/utils/bounded-cache';

export interface AdaptiveAccentPair {
    dark: string;
    light: string;
}

const DEFAULT_DARK_ACCENT = '#cbd5e1';
const DEFAULT_LIGHT_ACCENT = '#1e293b';

// Representative frosted-canvas backgrounds for contrast checks.
// A 73% black veil over white artwork, with the 12% white active-surface tint.
const DARK_BRIGHT_FROST_REF = '#5b5b5b';
// An 84% white veil over black artwork, with the 8% active-surface tint.
const LIGHT_PRIMARY_REF = '#c6c7c8';

export const MIN_CONTRAST_RATIO = 4.5;
const MIN_ACCENT_CHROMA = 8;
const MAX_DARK_CHROMA = 56;
const MAX_LIGHT_CHROMA = 60;

export type RgbTuple = [number, number, number];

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

const DARK_BRIGHT_FROST_RGB = parseHexColor(DARK_BRIGHT_FROST_REF)!;
const LIGHT_PRIMARY_RGB = parseHexColor(LIGHT_PRIMARY_REF)!;

const deriveAccent = (mode: 'dark' | 'light', primary: Hct, secondary?: Hct) => {
    const dark = mode === 'dark';
    const extreme = dark ? primary.tone > 88 : primary.tone < 24;
    const fallback =
        (primary.chroma < MIN_ACCENT_CHROMA || extreme) &&
        secondary &&
        secondary.chroma >= MIN_ACCENT_CHROMA
            ? secondary
            : undefined;
    const candidate = fallback ?? primary;
    if (candidate.chroma < MIN_ACCENT_CHROMA) {
        return dark ? DEFAULT_DARK_ACCENT : DEFAULT_LIGHT_ACCENT;
    }
    const minChroma = fallback ? (dark ? 30 : 36) : MIN_ACCENT_CHROMA;
    const chroma = clamp(candidate.chroma, minChroma, dark ? MAX_DARK_CHROMA : MAX_LIGHT_CHROMA);
    const background = dark ? DARK_BRIGHT_FROST_RGB : LIGHT_PRIMARY_RGB;
    const limit = dark ? 96 : 15;
    // Start near the background contrast boundary. Moving farther toward white
    // or black washes out the cover hue and makes it harder to distinguish from ink.
    const luminance = getRelativeLuminance(background) + 0.05;
    const boundary = dark ? luminance * MIN_CONTRAST_RATIO : luminance / MIN_CONTRAST_RATIO;
    let tone = Math.round(lstarFromY(100 * (boundary - 0.05)));
    for (;;) {
        const argb = Hct.from(candidate.hue, chroma, tone).toInt();
        if (
            tone === limit ||
            getContrastRatio(argbToRgbTuple(argb), background) >= MIN_CONTRAST_RATIO
        ) {
            return hexFromArgb(argb);
        }
        tone = dark ? Math.min(limit, tone + 1) : Math.max(limit, tone - 1);
    }
};

const adaptiveAccentCache = new BoundedCache<AdaptiveAccentPair>(200);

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
    const cacheKey = `${primaryKey}|${secondaryKey}`;
    const cached = adaptiveAccentCache.get(cacheKey);
    if (cached) return cached;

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
        dark: deriveAccent('dark', hct, secondaryHct),
        light: deriveAccent('light', hct, secondaryHct),
    };

    adaptiveAccentCache.set(cacheKey, derived);
    return derived;
};
