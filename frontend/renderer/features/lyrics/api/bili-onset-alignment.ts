import type { AudioFeatures } from '/@/shared/backend/audio';
import type { SynchronizedLyrics } from '/@/shared/types/domain-types';

import { normalizeLyrics } from './lyrics-utils';

export interface LyricTiming {
    delayMs: number;
    scale: number;
}

const MAX_ANCHORS = 96;
const MAX_DRIFT = 0.008;
const MAX_DELAY_MS = 12000;

/** Map provider time to audio time. Ambiguous rhythmic matches leave timing intact. */
export function fitBiliOnsets(
    lines: SynchronizedLyrics,
    { onsets, stepMs }: Pick<AudioFeatures, 'onsets' | 'stepMs'>,
): LyricTiming | null {
    if (stepMs !== 40 || !onsets.length || onsets.length > 15000) return null;
    const starts = anchors(lines, stepMs, onsets.length);
    if (starts.length < 12 || (starts.at(-1)! - starts[0]) * stepMs < 20000) return null;
    const radius = MAX_DELAY_MS / stepMs;
    const padding = radius + 16;
    const evidence = onsetEvidence(onsets, padding);
    if (!evidence) return null;
    const { best, center, limit, scores, span, width } = scoreDelays(
        starts,
        evidence,
        radius,
        padding,
    );
    if (scores[best] < 0.55) return null;
    const lag = (best % width) - radius;
    const drift = Math.floor(best / width) - limit;
    for (let i = 0; i < scores.length; i++) {
        if (scores[best] - scores[i] >= 0.1) continue;
        // Maximum disagreement at either endpoint, in frames.
        const distance =
            Math.abs((i % width) - radius - lag) + Math.abs(Math.floor(i / width) - limit - drift);
        if (distance > 5) return null;
    }
    const slope = (2 * drift) / span;
    return { delayMs: Math.round((lag - slope * center) * stepMs), scale: 1 + slope };
}

function anchors(lines: SynchronizedLyrics, step: number, frames: number) {
    const starts = normalizeLyrics(lines)
        .filter((line) => line.text.trim() && line.startMs > 0)
        .map((line) => line.startMs / step)
        .filter((start) => start < frames)
        .sort((a, b) => a - b);
    // A duet or a repeated translation must not count as independent evidence.
    const distinct: number[] = [];
    for (const start of starts) {
        if (start - (distinct.at(-1) ?? -Infinity) >= 500 / step) distinct.push(start);
    }
    if (distinct.length <= MAX_ANCHORS) return distinct;
    return Array.from(
        { length: MAX_ANCHORS },
        (_, i) => distinct[Math.round((i * (distinct.length - 1)) / (MAX_ANCHORS - 1))],
    );
}

// Cap loud transients and allow one frame of timestamp jitter. Padding lets
// out-of-range lines contribute zero rather than reward short overlaps.
function onsetEvidence(onsets: number[], padding: number) {
    let sum = 0;
    let squares = 0;
    for (const value of onsets) {
        if (!Number.isFinite(value) || value < 0 || value > 255) return null;
        sum += value;
        squares += value * value;
    }
    const mean = sum / onsets.length;
    const sigma = Math.sqrt(Math.max(0, squares / onsets.length - mean * mean));
    if (!sigma) return null;
    const evidence = new Float32Array(onsets.length + 2 * padding);
    for (let i = 0; i < onsets.length; i++) {
        const strength = Math.min(1, (onsets[i] - mean) / sigma - 1);
        if (strength <= 0) continue;
        const j = i + padding;
        evidence[j] = Math.max(evidence[j], strength);
        evidence[j - 1] = Math.max(evidence[j - 1], strength * 0.7);
        evidence[j + 1] = Math.max(evidence[j + 1], strength * 0.7);
    }
    return evidence;
}

// For each tempo hypothesis, accumulate both halves over all candidate delays.
// Limit the score if either half has little support (e.g. instrumental intro).
function scoreDelays(starts: number[], evidence: Float32Array, radius: number, padding: number) {
    const width = radius * 2 + 1;
    const span = starts.at(-1)! - starts[0];
    const center = starts[0] + span / 2;
    // Search in two-frame increments of total drift, up to 1.2s end to end.
    const limit = Math.min(15, Math.floor((span * MAX_DRIFT) / 2));
    const scores = new Float32Array(width * (2 * limit + 1));
    const first = new Float32Array(width);
    const last = new Float32Array(width);
    const split = Math.floor(starts.length / 2);
    let best = 0;
    for (let drift = -limit; drift <= limit; drift++) {
        first.fill(0);
        last.fill(0);
        for (let i = 0; i < starts.length; i++) {
            const t = starts[i];
            const base = Math.round(t + ((t - center) * 2 * drift) / span) + padding - radius;
            const half = i < split ? first : last;
            for (let j = 0; j < width; j++) half[j] += evidence[base + j];
        }
        for (let j = 0; j < width; j++) {
            const index = (drift + limit) * width + j;
            const a = first[j] / split;
            const b = last[j] / (starts.length - split);
            scores[index] = Math.min((a + b) / 2, Math.min(a, b) + 0.12) - Math.abs(drift) * 0.002;
            if (scores[index] > scores[best]) best = index;
        }
    }
    return { best, center, limit, scores, span, width };
}
