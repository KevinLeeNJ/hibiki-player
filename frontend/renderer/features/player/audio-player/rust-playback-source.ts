import type { AudioTrack } from '/@/shared/backend/audio';

import { registerWaveformInstance } from './waveform-cache';

export type ResolveSource = () => Promise<PlaybackSource>;
export type TrackAnalysis = Pick<AudioTrack, 'analysis' | 'transitionHints' | 'waveformPreview'>;

export type TrackInput = Omit<
    AudioTrack,
    'instanceId' | 'queueRevision' | 'url' | keyof TrackAnalysis
> & {
    waveform?: { key: string; preview?: Promise<TrackAnalysis> };
};
type PlaybackSource = string | { isTrial: boolean; url: string };

export function bindTrack(
    input: TrackInput,
    instanceId: string,
    queueRevision: number,
    url: string,
    preview?: TrackAnalysis,
): AudioTrack {
    const { waveform, ...track } = input;
    registerWaveformInstance(instanceId, waveform?.key);
    return { ...track, instanceId, queueRevision, url, ...preview };
}

export function sourceInfo(source: PlaybackSource) {
    return typeof source === 'string' ? { isTrial: false, url: source } : source;
}
