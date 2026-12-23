import { describe, expect, it } from 'vitest';

import {
    buildSmoothBeziers,
    samplePerceptualBands,
    tameCurveSpikes,
} from '/@/renderer/features/visualizer/components/audiomotionanalyzer/smooth-curve-math';

describe('smooth-curve-math', () => {
    it('samples FFT magnitudes into dense perceptual bands without zero-dropping uniform energy', () => {
        const fft = new Uint8Array(2048).fill(140);
        const bands = samplePerceptualBands(fft, 48000, 140, 20, 20000);
        expect(bands).toHaveLength(140);
        for (const value of bands) {
            expect(value).toBeGreaterThan(0.5);
            expect(value).toBeLessThan(0.6);
        }
    });

    it('tames isolated single-bin needle spikes while keeping broad musical peaks intact', () => {
        const isolatedSpike = [0.2, 0.2, 0.95, 0.2, 0.2];
        const tamed = tameCurveSpikes(isolatedSpike);
        expect(tamed[2]).toBeLessThan(0.55);

        const broadPeak = [0.2, 0.55, 0.85, 0.65, 0.25];
        const smoothBroad = tameCurveSpikes(broadPeak);
        expect(smoothBroad[2]).toBeGreaterThan(0.68);
    });

    it('clamps cubic Bezier control points inside vertical bounds', () => {
        const segments = buildSmoothBeziers(
            [
                { x: 0, y: 100 },
                { x: 20, y: 20 },
                { x: 40, y: 100 },
                { x: 60, y: 100 },
            ],
            0.48,
            100,
            0,
        );
        expect(segments).toHaveLength(3);
        for (const seg of segments) {
            expect(seg.cp1y).toBeLessThanOrEqual(100);
            expect(seg.cp2y).toBeLessThanOrEqual(100);
            expect(seg.cp1y).toBeGreaterThanOrEqual(0);
            expect(seg.cp2y).toBeGreaterThanOrEqual(0);
        }
    });
});
