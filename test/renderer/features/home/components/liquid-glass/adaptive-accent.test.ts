import { describe, expect, it } from 'vitest';

import {
    deriveAdaptiveAccents,
    getContrastRatio,
    parseColorToRgb,
} from '/@/renderer/features/home/components/liquid-glass/adaptive-accent';

const hexToRgb = (hex: string) => {
    const parsed = parseColorToRgb(hex);
    if (!parsed) throw new Error(`Expected valid color, got: ${hex}`);
    return parsed;
};

describe('deriveAdaptiveAccents', () => {
    it('lifts dark muddy purple covers into high-contrast luminous dark accents', () => {
        const result = deriveAdaptiveAccents('#1a1738');
        const darkPrimaryRef = hexToRgb('#2d3340');
        const darkBrightFrostRef = hexToRgb('#5e6675');
        const lightRef = hexToRgb('#dfe5ec');

        expect(getContrastRatio(hexToRgb(result.dark), darkPrimaryRef)).toBeGreaterThanOrEqual(4.5);
        expect(getContrastRatio(hexToRgb(result.dark), darkBrightFrostRef)).toBeGreaterThanOrEqual(
            3.2,
        );
        expect(getContrastRatio(hexToRgb(result.light), lightRef)).toBeGreaterThanOrEqual(4.5);
    });

    it('darkens pale washed-out light covers into readable light-mode accents', () => {
        const result = deriveAdaptiveAccents('#f2e5d0');
        const darkPrimaryRef = hexToRgb('#2d3340');
        const lightRef = hexToRgb('#dfe5ec');

        expect(getContrastRatio(hexToRgb(result.dark), darkPrimaryRef)).toBeGreaterThanOrEqual(4.5);
        expect(getContrastRatio(hexToRgb(result.light), lightRef)).toBeGreaterThanOrEqual(4.5);
    });

    it('supports rgb()/rgba() inputs and falls back cleanly for invalid values', () => {
        const fromRgb = deriveAdaptiveAccents('rgb(40, 20, 90)');
        const fromHex = deriveAdaptiveAccents('#28145a');
        expect(fromRgb).toEqual(fromHex);

        expect(deriveAdaptiveAccents('not-a-color')).toEqual({
            dark: '#cbd5e1',
            light: '#1e293b',
        });
        expect(deriveAdaptiveAccents(null)).toEqual({
            dark: '#cbd5e1',
            light: '#1e293b',
        });
    });

    it('maps monochrome covers to crisp neutral high-contrast accents', () => {
        expect(deriveAdaptiveAccents('#111111')).toEqual({
            dark: '#cbd5e1',
            light: '#1e293b',
        });
        expect(deriveAdaptiveAccents('#e8e8e8')).toEqual({
            dark: '#cbd5e1',
            light: '#1e293b',
        });
    });
});
