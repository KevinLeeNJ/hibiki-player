import {
    getContrastRatio,
    MIN_CONTRAST_RATIO,
    parseColorToRgb,
    type RgbTuple as Rgb,
} from '/@/renderer/themes/adaptive-accent';

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];

const tint = (surface: Rgb, overlay: Rgb, opacity: number): Rgb =>
    surface.map((channel, index) =>
        Math.round(channel + (overlay[index] - channel) * opacity),
    ) as Rgb;

const cssRgb = (rgb: Rgb) => `rgb(${rgb.join(', ')})`;

export const expandedAlbumColors = (background: string | undefined) => {
    // The hook emits opaque rgb() for extracted covers and transparent rgba() on failure.
    if (!background || background.startsWith('rgba(')) return undefined;
    const surface = parseColorToRgb(background);
    if (!surface) return undefined;

    const ink = getContrastRatio(surface, BLACK) > getContrastRatio(surface, WHITE) ? BLACK : WHITE;
    // Tint toward the text for visible feedback unless the combined state loses contrast.
    const hover = 0.2;
    const selected = 0.14;
    const combined = 1 - (1 - hover) * (1 - selected);
    const opposite = ink === BLACK ? WHITE : BLACK;
    const overlay =
        getContrastRatio(ink, tint(surface, ink, combined)) >= MIN_CONTRAST_RATIO ? ink : opposite;

    return {
        '--album-hover': cssRgb(tint(surface, overlay, hover)),
        '--album-ink': cssRgb(ink),
        '--album-selected': cssRgb(tint(surface, overlay, selected)),
        '--album-selected-hover': cssRgb(tint(surface, overlay, combined)),
        '--album-surface': cssRgb(surface),
    };
};
