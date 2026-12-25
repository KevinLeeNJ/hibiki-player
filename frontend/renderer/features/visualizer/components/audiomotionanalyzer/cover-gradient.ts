export interface CoverGradientConfig {
    bgColor: string;
    colorStops: Array<{ color: string; level?: number; pos?: number }>;
}

const DEFAULT_DARK_STOPS = ['#60a5fa', '#a78bfa', '#f472b6'];
const DEFAULT_LIGHT_STOPS = ['#1d4ed8', '#6d28d9', '#be185d'];

export function buildCoverGradientConfig(
    accentHex: null | string,
    isLight: boolean,
): CoverGradientConfig {
    if (!accentHex) {
        const stops = isLight ? DEFAULT_LIGHT_STOPS : DEFAULT_DARK_STOPS;
        return {
            bgColor: 'transparent',
            colorStops: [
                { color: stops[0], pos: 0 },
                { color: stops[1], pos: 0.5 },
                { color: stops[2], pos: 1 },
            ],
        };
    }

    const baseFactor = isLight ? 1.18 : 0.78;
    const tipFactor = isLight ? 0.72 : 1.24;
    return {
        bgColor: 'transparent',
        colorStops: [
            { color: shiftHexLightness(accentHex, baseFactor), pos: 0 },
            { color: accentHex, pos: 0.55 },
            { color: shiftHexLightness(accentHex, tipFactor), pos: 1 },
        ],
    };
}

function shiftHexLightness(hex: string, factor: number): string {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return hex;
    const r = Math.min(
        255,
        Math.max(0, Math.round(Number.parseInt(clean.slice(0, 2), 16) * factor)),
    );
    const g = Math.min(
        255,
        Math.max(0, Math.round(Number.parseInt(clean.slice(2, 4), 16) * factor)),
    );
    const b = Math.min(
        255,
        Math.max(0, Math.round(Number.parseInt(clean.slice(4, 6), 16) * factor)),
    );
    return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}
