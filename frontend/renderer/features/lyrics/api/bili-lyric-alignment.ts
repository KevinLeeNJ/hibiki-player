import { normalizeLyrics } from './lyrics-utils';

import { SynchronizedLyrics } from '/@/shared/types/domain-types';

interface Fit {
    lag: number;
    score: number;
}

/** Return a player-clock correction, never a change to the provider's timestamps. */
export function fitBiliLyricsOffset(
    lines: SynchronizedLyrics,
    durationMs: number,
    peaks: number[],
) {
    const step = durationMs / peaks.length;
    if (peaks.length !== 256 || !Number.isFinite(step) || step < 100 || step > 1500) return 0;
    if (peaks.some((p) => !Number.isFinite(p) || p < 0 || p > 255)) return 0;
    // Progressive waveforms use zeroes for undecoded audio. Require a substantial,
    // contiguous region so a seek or a short intro cannot determine the shift.
    const first = peaks.findIndex((p) => p > 0) + 1;
    const end = peaks.findLastIndex((p) => p > 0) + 1;
    if (end - first < 96 || peaks.slice(first, end).includes(0)) return 0;

    const starts = new Set(
        normalizeLyrics(lines)
            .filter((line) => line.text.trim() && line.startMs > 0)
            .map((line) => Math.floor(line.startMs / step)),
    );
    if (starts.size < 10) return 0;
    const rises = peaks.map((p, i) => Math.max(0, p - (peaks[i - 1] ?? p)));
    const radius = Math.floor(12000 / step);
    const middle = Math.floor((first + end) / 2);
    const lag = bestLag(rises, starts, radius, first, middle);
    if (!lag || lag !== bestLag(rises, starts, radius, middle, end)) return 0;
    // The player adds offset to the audio position, hence late audio needs a negative offset.
    return -Math.round(lag * step);
}

function bestLag(rises: number[], starts: Set<number>, radius: number, first: number, end: number) {
    const fits = Array.from({ length: 2 * radius + 1 }, (_, i) =>
        fit(rises, starts, i - radius, first, end),
    ).sort((a, b) => b.score - a.score);
    const best = fits[0];
    if (best.score < 0.12 || best.score - fits[1].score < 0.06) return null;
    return best.lag;
}

// Fit peak rise = baseline + weight * lineStart(t - lag) by least squares.
// For a binary predictor the fitted levels are the means of the two groups.
function fit(rises: number[], starts: Set<number>, lag: number, first: number, end: number): Fit {
    let sum = 0;
    let squares = 0;
    let onsets = 0;
    let onsetSum = 0;
    for (let i = first; i < end; i++) {
        const y = rises[i];
        sum += y;
        squares += y * y;
        if (starts.has(i - lag)) {
            onsets++;
            onsetSum += y;
        }
    }
    const n = end - first;
    const variance = squares - (sum * sum) / n;
    if (onsets < 5 || n - onsets < 10 || variance <= 0) return { lag, score: 0 };
    const weight = onsetSum / onsets - (sum - onsetSum) / (n - onsets);
    const explained = (weight * weight * onsets * (n - onsets)) / n;
    return { lag, score: weight > 0 ? explained / variance : 0 };
}
