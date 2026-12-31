import { argbFromRgb, Hct } from '@material/material-color-utilities';
import { describe, expect, it } from 'vitest';

import {
    deriveAdaptiveAccents,
    getContrastRatio,
    parseColorToRgb,
} from '/@/renderer/themes/adaptive-accent';

const hexToRgb = (hex: string) => {
    const parsed = parseColorToRgb(hex);
    if (!parsed) throw new Error(`Expected valid color, got: ${hex}`);
    return parsed;
};

const toHct = (hex: string): Hct => {
    const [r, g, b] = hexToRgb(hex);
    return Hct.fromInt(argbFromRgb(r, g, b));
};

const circularHueDiff = (a: number, b: number): number => {
    const diff = Math.abs(a - b) % 360;
    return diff > 180 ? 360 - diff : diff;
};

describe('deriveAdaptiveAccents', () => {
    it('keeps accent text and filled controls readable on extreme covers and active rows', () => {
        // White artwork under the black veil + 12% white, black under white + 8% navy.
        const darkRow = hexToRgb('#5b5b5b');
        const lightRow = hexToRgb('#c6c7c8');
        for (const source of [
            '#000',
            '#fff',
            '#808080',
            '#ffc107',
            '#00ff00',
            '#0000ff',
            '#e11d48',
        ]) {
            const pair = deriveAdaptiveAccents(source);
            const dark = hexToRgb(pair.dark);
            const light = hexToRgb(pair.light);
            expect(getContrastRatio(dark, darkRow)).toBeGreaterThanOrEqual(4.5);
            expect(getContrastRatio(light, lightRow)).toBeGreaterThanOrEqual(4.5);
            expect(getContrastRatio(dark, hexToRgb('#0f172a'))).toBeGreaterThanOrEqual(4.5);
            expect(getContrastRatio(light, hexToRgb('#fff'))).toBeGreaterThanOrEqual(4.5);
        }
    });

    it.each(['#fff28b', '#ffe4e0', '#061865', '#451015', '#248c85'])(
        'keeps %s distinct from ordinary ink without changing its hue',
        (source) => {
            const pair = deriveAdaptiveAccents(source);
            expect(getContrastRatio(hexToRgb(pair.dark), hexToRgb('#fff'))).toBeGreaterThan(1.4);
            expect(getContrastRatio(hexToRgb(pair.light), hexToRgb('#0f172a'))).toBeGreaterThan(2);
            for (const color of [pair.dark, pair.light]) {
                expect(circularHueDiff(toHct(color).hue, toHct(source).hue)).toBeLessThan(12);
            }
        },
    );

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

    it('preserves muted chroma without artificial saturation boost on vintage covers', () => {
        const darkPrimaryRef = hexToRgb('#2d3340');
        const lightRef = hexToRgb('#dfe5ec');

        for (const sourceHex of ['#c9b393', '#a58e76']) {
            const sourceHct = toHct(sourceHex);
            const result = deriveAdaptiveAccents(sourceHex);
            const darkHct = toHct(result.dark);
            const lightHct = toHct(result.light);

            expect(sourceHct.chroma).toBeGreaterThanOrEqual(10);
            expect(getContrastRatio(hexToRgb(result.dark), darkPrimaryRef)).toBeGreaterThanOrEqual(
                4.5,
            );
            expect(getContrastRatio(hexToRgb(result.light), lightRef)).toBeGreaterThanOrEqual(4.5);
            expect(darkHct.chroma).toBeLessThanOrEqual(sourceHct.chroma + 2);
            expect(lightHct.chroma).toBeLessThanOrEqual(sourceHct.chroma + 2);
        }

        // Near-neutral warm stone below chroma threshold falls back cleanly to neutral accents.
        expect(deriveAdaptiveAccents('#d8cfc2')).toEqual({
            dark: '#cbd5e1',
            light: '#1e293b',
        });
    });

    it('preserves perceptual HCT hue across dark and light accents', () => {
        const sourceHex = '#1f6feb';
        const sourceHct = toHct(sourceHex);
        const result = deriveAdaptiveAccents(sourceHex);

        expect(circularHueDiff(toHct(result.dark).hue, sourceHct.hue)).toBeLessThan(10);
        expect(circularHueDiff(toHct(result.light).hue, sourceHct.hue)).toBeLessThan(10);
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

    it('falls back to secondary cover color when primary is too black (light) or too white (dark)', () => {
        const nearBlackWithBlue = deriveAdaptiveAccents('#0f0f10', '#2563eb');
        expect(toHct(nearBlackWithBlue.light).chroma).toBeGreaterThan(20);
        expect(
            circularHueDiff(toHct(nearBlackWithBlue.light).hue, toHct('#2563eb').hue),
        ).toBeLessThan(12);

        const nearWhiteWithRose = deriveAdaptiveAccents('#f5f5f5', '#e11d48');
        expect(toHct(nearWhiteWithRose.dark).chroma).toBeGreaterThan(20);
        expect(
            circularHueDiff(toHct(nearWhiteWithRose.dark).hue, toHct('#e11d48').hue),
        ).toBeLessThan(12);

        // Dark crimson accent on a black cover stays unmistakably red in light mode.
        const nearBlackWithDarkRed = deriveAdaptiveAccents('#0f0f10', '#5e1414');
        expect(toHct(nearBlackWithDarkRed.light).chroma).toBeGreaterThanOrEqual(30);
        expect(toHct(nearBlackWithDarkRed.light).tone).toBeGreaterThanOrEqual(24);
    });
});
