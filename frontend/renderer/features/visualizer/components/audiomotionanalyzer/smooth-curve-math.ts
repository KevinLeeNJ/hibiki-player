export interface BezierSegment {
    cp1x: number;
    cp1y: number;
    cp2x: number;
    cp2y: number;
    x: number;
    y: number;
}

export interface CurvePoint {
    x: number;
    y: number;
}

/**
 * Converts dense band points into smooth Catmull-Rom cubic Bezier segments,
 * clamping control points so the curve never overshoots below the baseline.
 */
export function buildSmoothBeziers(
    points: CurvePoint[],
    tension = 0.5,
    maxY?: number,
    minY = 0,
): BezierSegment[] {
    if (points.length < 2) return [];
    const scale = tension / 3;
    const segments: BezierSegment[] = [];

    for (let i = 0; i < points.length - 1; i += 1) {
        const p0 = points[Math.max(0, i - 1)];
        const p1 = points[i];
        const p2 = points[i + 1];
        const p3 = points[Math.min(points.length - 1, i + 2)];

        let cp1y = p1.y + (p2.y - p0.y) * scale;
        let cp2y = p2.y - (p3.y - p1.y) * scale;
        if (maxY !== undefined) {
            cp1y = Math.min(maxY, Math.max(minY, cp1y));
            cp2y = Math.min(maxY, Math.max(minY, cp2y));
        }

        segments.push({
            cp1x: p1.x + (p2.x - p0.x) * scale,
            cp1y,
            cp2x: p2.x - (p3.x - p1.x) * scale,
            cp2y,
            x: p2.x,
            y: p2.y,
        });
    }
    return segments;
}

/**
 * Samples FFT byte magnitudes into dense perceptually spaced bands (Bark-like
 * warp so low, mid, and high frequencies all retain clear musical detail without
 * raw 16k FFT zero-gaps between harmonics).
 */
export function samplePerceptualBands(
    fftData: Uint8Array,
    sampleRate: number,
    bandCount: number,
    minFreq: number,
    maxFreq: number,
): number[] {
    if (fftData.length === 0 || bandCount <= 0) return [];
    const nyquist = Math.max(1000, sampleRate / 2);
    const lo = Math.max(10, Math.min(minFreq, nyquist - 100));
    const hi = Math.max(lo + 100, Math.min(maxFreq, nyquist));
    const logLo = Math.log10(lo);
    const logRange = Math.log10(hi) - logLo;
    const hzPerBin = nyquist / fftData.length;

    const bands = new Array<number>(bandCount);
    for (let i = 0; i < bandCount; i += 1) {
        const f0 = Math.pow(10, logLo + (i / bandCount) * logRange);
        const f1 = Math.pow(10, logLo + ((i + 1) / bandCount) * logRange);
        const start = Math.max(1, Math.floor(f0 / hzPerBin));
        const end = Math.min(fftData.length, Math.max(start + 1, Math.ceil(f1 / hzPerBin)));

        let sum = 0;
        let peak = 0;
        let count = 0;
        for (let bin = start; bin < end; bin += 1) {
            const val = fftData[bin] / 255;
            sum += val;
            if (val > peak) peak = val;
            count += 1;
        }
        const avg = count > 0 ? sum / count : 0;
        // Blend RMS energy and peak to keep lively detail without comb-like drops to 0.
        bands[i] = Math.min(1, avg * 0.48 + peak * 0.52);
    }
    return bands;
}

/**
 * Applies a single light spatial smoothing pass ([0.18, 0.64, 0.18]) combined
 * with soft spike suppression: keeps real musical peaks and valleys crisp while
 * rounding off isolated 1-bin needle spikes.
 */
export function tameCurveSpikes(bands: number[]): number[] {
    const len = bands.length;
    if (len <= 2) return [...bands];

    const out = new Array<number>(len);
    for (let i = 0; i < len; i += 1) {
        const prev = bands[Math.max(0, i - 1)];
        const curr = bands[i];
        const next = bands[Math.min(len - 1, i + 1)];
        const neighborAvg = (prev + next) * 0.5;
        // Clamp isolated needles that shoot far above both immediate neighbors.
        const maxAllowed = Math.max(prev, next) + 0.24;
        const clamped = curr > maxAllowed ? neighborAvg + (curr - neighborAvg) * 0.42 : curr;
        out[i] = prev * 0.18 + clamped * 0.64 + next * 0.18;
    }
    return out;
}
