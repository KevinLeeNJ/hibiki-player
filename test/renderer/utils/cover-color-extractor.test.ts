import { argbFromRgb, Hct } from '@material/material-color-utilities';
import { describe, expect, it } from 'vitest';

import {
    COVER_SAMPLE_SIZE,
    extractDominantColorFromPixels,
} from '/@/renderer/utils/cover-color-extractor';

type Rgb = [number, number, number];

const buildPixels = (segments: Array<{ count: number; rgb: Rgb }>): Uint8ClampedArray => {
    const total = segments.reduce((sum, seg) => sum + seg.count, 0);
    const data = new Uint8ClampedArray(total * 4);
    let offset = 0;
    for (const seg of segments) {
        const [r, g, b] = seg.rgb;
        for (let i = 0; i < seg.count; i += 1) {
            data[offset] = r;
            data[offset + 1] = g;
            data[offset + 2] = b;
            data[offset + 3] = 255;
            offset += 4;
        }
    }
    return data;
};

const toHct = (hex: string): Hct => {
    const r = Number.parseInt(hex.slice(1, 3), 16);
    const g = Number.parseInt(hex.slice(3, 5), 16);
    const b = Number.parseInt(hex.slice(5, 7), 16);
    return Hct.fromInt(argbFromRgb(r, g, b));
};

const circularHueDiff = (a: number, b: number): number => {
    const diff = Math.abs(a - b) % 360;
    return diff > 180 ? 360 - diff : diff;
};

describe('extractDominantColorFromPixels', () => {
    it('ignores tiny high-saturation logos (<5%) on warm cream covers', () => {
        const cream: Rgb = [238, 224, 198];
        const neonRed: Rgb = [255, 0, 32];
        const pixels = buildPixels([
            { count: 970, rgb: cream },
            { count: 30, rgb: neonRed },
        ]);

        const result = extractDominantColorFromPixels(pixels);
        const resultHct = toHct(result.hex);
        const creamHct = toHct('#eee0c6');

        expect(circularHueDiff(resultHct.hue, creamHct.hue)).toBeLessThan(20);
        expect(result.isLight).toBe(true);
    });

    it('prefers area-dominant navy over a smaller crimson accent', () => {
        const navy: Rgb = [24, 52, 108];
        const crimson: Rgb = [196, 36, 56];
        const pixels = buildPixels([
            { count: 750, rgb: navy },
            { count: 250, rgb: crimson },
        ]);

        const result = extractDominantColorFromPixels(pixels);
        expect(circularHueDiff(toHct(result.hex).hue, toHct('#18346c').hue)).toBeLessThan(15);
        expect(result.isDark).toBe(true);
    });

    it('selects a vivid teal subject over a dull neutral gray background', () => {
        const gray: Rgb = [120, 120, 122];
        const teal: Rgb = [0, 168, 150];
        const pixels = buildPixels([
            { count: 700, rgb: gray },
            { count: 300, rgb: teal },
        ]);

        const result = extractDominantColorFromPixels(pixels);
        expect(circularHueDiff(toHct(result.hex).hue, toHct('#00a896').hue)).toBeLessThan(15);
    });

    it('returns a neutral gray for monochrome black-and-white covers', () => {
        const pixels = buildPixels([
            { count: 550, rgb: [30, 30, 30] },
            { count: 450, rgb: [220, 220, 220] },
        ]);

        const result = extractDominantColorFromPixels(pixels);
        expect(toHct(result.hex).chroma).toBeLessThan(5);
    });

    it('picks an actual color present on split complementary covers instead of averaging them', () => {
        const red: Rgb = [215, 42, 42];
        const blue: Rgb = [32, 92, 215];
        const pixels = buildPixels([
            { count: 500, rgb: red },
            { count: 500, rgb: blue },
        ]);

        const result = extractDominantColorFromPixels(pixels);
        const hue = toHct(result.hex).hue;
        const nearRed = circularHueDiff(hue, toHct('#d72a2a').hue) < 15;
        const nearBlue = circularHueDiff(hue, toHct('#205cd7').hue) < 15;
        expect(nearRed || nearBlue).toBe(true);
        expect(result.secondaryHex).toBeDefined();
    });

    it('extracts a chromatic secondaryHex even when the dominant color is near-black', () => {
        const pixels = buildPixels([
            { count: 970, rgb: [12, 12, 12] },
            { count: 30, rgb: [220, 48, 48] },
        ]);

        const result = extractDominantColorFromPixels(pixels);
        expect(toHct(result.hex).tone).toBeLessThan(20);
        expect(result.secondaryHex).toBeDefined();
        expect(toHct(result.secondaryHex!).chroma).toBeGreaterThan(20);
    });

    it('captures a tiny 0.4% red focal accent on a near-black monochrome cover', () => {
        const pixels = buildPixels([
            { count: 996, rgb: [16, 16, 16] },
            { count: 4, rgb: [180, 24, 24] },
        ]);

        const result = extractDominantColorFromPixels(pixels);
        expect(toHct(result.hex).tone).toBeLessThan(20);
        expect(result.secondaryHex).toBeDefined();
        expect(toHct(result.secondaryHex!).chroma).toBeGreaterThan(25);
    });

    it('processes a full 48x48 pixel sample buffer rapidly', () => {
        const total = COVER_SAMPLE_SIZE * COVER_SAMPLE_SIZE;
        const data = new Uint8ClampedArray(total * 4);
        for (let i = 0; i < total; i += 1) {
            data[i * 4] = (i * 7) % 256;
            data[i * 4 + 1] = (i * 13) % 256;
            data[i * 4 + 2] = (i * 29) % 256;
            data[i * 4 + 3] = 255;
        }

        const start = performance.now();
        const result = extractDominantColorFromPixels(data);
        const elapsedMs = performance.now() - start;

        expect(result.hex).toMatch(/^#[0-9a-f]{6}$/);
        expect(elapsedMs).toBeLessThan(50);
    });
});
