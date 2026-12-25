import type { TrackAnalysis } from './rust-playback-session';

import { restoreAudioFeatures } from './audio-features';
import { requestWaveformPreview } from './waveform-request';

type Needs = {
    durationMs: number;
    lyrics: boolean;
    recommend: boolean;
    smart: boolean;
    waveform: boolean;
};

// Called in parallel with URL resolution. Ordinary playback accumulates features
// from existing PCM. Eager consumers share the waveform decoder and its cancellation.
export async function prepareTrackAnalysis(key: string, needs: Needs): Promise<TrackAnalysis> {
    const { durationMs, lyrics, recommend, smart, waveform } = needs;
    const eligible = durationMs >= 2000 && durationMs <= 600000;
    const cached = eligible ? cachedFeatures(key) : undefined;
    const missingPeaks = waveform && (await requestWaveformPreview(key));
    const options: TrackAnalysis = missingPeaks ? { waveformPreview: true } : {};
    if (!eligible) return options;
    const features = await cached;
    if (features && (!lyrics || features.onsets.length)) {
        if (smart) {
            const { bpm, confidence, introEnergy, introMs, outroEnergy, outroMs } = features;
            options.transitionHints = {
                bpm,
                confidence,
                introEnergy,
                introMs,
                outroEnergy,
                outroMs,
            };
        }
        return options;
    }
    if (lyrics || smart || recommend || missingPeaks) {
        options.waveformPreview = true;
        options.analysis = lyrics ? 'lyrics' : 'preview';
    } else {
        options.analysis = 'live';
    }
    return options;
}

async function cachedFeatures(key: string) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), 12);
    });
    try {
        return await Promise.race([restoreAudioFeatures(key), timeout]);
    } finally {
        clearTimeout(timer);
    }
}
