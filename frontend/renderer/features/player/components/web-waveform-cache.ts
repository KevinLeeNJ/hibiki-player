import { BoundedCache } from '/@/shared/utils/bounded-cache';

type WebWaveform = { duration: number; peaks: number[][] };

// Retain a small envelope, never the decoded AudioBuffer, blob or signed URL.
export const webWaveforms = new BoundedCache<WebWaveform>(12);

export function cacheWebWaveform(
    key: string,
    source: {
        exportPeaks(options: { channels: number; maxLength: number }): number[][];
        getDecodedData(): null | Pick<AudioBuffer, 'duration' | 'length'>;
    },
) {
    const audio = source.getDecodedData();
    if (!audio || audio.length <= 1 || !Number.isFinite(audio.duration) || audio.duration <= 0)
        return;
    const peaks = source.exportPeaks({ channels: 2, maxLength: Math.min(audio.length, 2048) });
    webWaveforms.set(key, { duration: audio.duration, peaks });
}
