import { VisualizerSamples } from '/@/shared/backend/audio';
import { decodeVisualizerPacket } from '/@/shared/backend/visualizer-packet';

const START_DELAY = 0.045;
const MAX_LEAD = 0.15;
const STEREO_FRAME_BYTES = 4;
const SILENT_SINK = { type: 'none' } as const;

export class NativeVisualizerInput {
    readonly node: GainNode;
    private generation: number | undefined;
    private readonly muteNode: GainNode | null;
    private nextTime = 0;
    private sources = new Set<AudioBufferSourceNode>();

    constructor(
        private context: AudioContext,
        muteOutput = false,
    ) {
        this.node = context.createGain();
        if (muteOutput) {
            const mute = context.createGain();
            mute.gain.value = 0;
            this.node.connect(mute);
            mute.connect(context.destination);
            this.muteNode = mute;
        } else {
            this.node.connect(context.destination);
            this.muteNode = null;
        }
    }

    dispose(): void {
        this.reset();
        try {
            if (this.muteNode) {
                this.node.disconnect(this.muteNode);
                this.muteNode.disconnect(this.context.destination);
            } else {
                this.node.disconnect(this.context.destination);
            }
        } catch (error) {
            if (!isInvalidAccessError(error)) {
                throw error;
            }
        }
    }

    push(samples: VisualizerSamples): void {
        if (this.context.state !== 'running') return;
        this.scheduleBuffer(samples.generation, decodeStereoPcm(this.context, samples));
    }

    pushBinary(packet: ArrayBuffer | ArrayBufferView): void {
        if (this.context.state !== 'running') return;
        const decoded = decodeVisualizerPacket(packet);
        this.scheduleBuffer(
            decoded.generation,
            decodeStereoInt16Pcm(this.context, decoded.pcm, decoded.sampleRate),
        );
    }

    reset(): void {
        for (const source of this.sources) {
            source.onended = null;
            source.stop();
            source.disconnect();
        }
        this.sources.clear();
        this.nextTime = 0;
    }

    private scheduleBuffer(generation: number, buffer: AudioBuffer): void {
        const now = this.context.currentTime;
        if (this.generation !== generation || this.nextTime > now + MAX_LEAD) {
            this.reset();
        }
        this.generation = generation;
        const source = this.context.createBufferSource();
        source.buffer = buffer;
        source.connect(this.node);
        this.sources.add(source);
        source.onended = () => {
            source.disconnect();
            this.sources.delete(source);
        };
        const start = this.nextTime > now ? this.nextTime : now + START_DELAY;
        source.start(start);
        this.nextTime = start + buffer.duration;
    }
}

export function createSilentAudioContext(
    latencyHint: AudioContextLatencyCategory = 'interactive',
): AudioContext {
    const options = { latencyHint, sinkId: SILENT_SINK };
    const context = new AudioContext(options) as AudioContext & { sinkId?: { type: string } };
    if (context.sinkId?.type !== 'none') {
        void context.close();
        throw new Error('Silent audio sink unavailable');
    }
    return context;
}

export function isInvalidAccessError(error: unknown): boolean {
    return (
        typeof error === 'object' &&
        error !== null &&
        'name' in error &&
        (error as { name?: unknown }).name === 'InvalidAccessError'
    );
}

export function supportsSilentAudioContext(): boolean {
    return typeof AudioContext !== 'undefined' && 'sinkId' in AudioContext.prototype;
}

export function supportsWebAudioContext(): boolean {
    return typeof AudioContext !== 'undefined';
}

function decodeStereoInt16Pcm(
    context: AudioContext,
    pcm: Int16Array,
    sampleRate: number,
): AudioBuffer {
    const frames = pcm.length / 2;
    const buffer = context.createBuffer(2, frames, sampleRate);
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(1);
    for (let i = 0; i < frames; i++) {
        left[i] = pcm[i * 2] / 32768;
        right[i] = pcm[i * 2 + 1] / 32768;
    }
    return buffer;
}

function decodeStereoPcm(
    context: AudioContext,
    { pcm, sampleRate }: VisualizerSamples,
): AudioBuffer {
    const bytes = atob(pcm);
    if (!bytes.length || bytes.length % STEREO_FRAME_BYTES !== 0) {
        throw new Error('Invalid stereo PCM packet');
    }
    const buffer = context.createBuffer(2, bytes.length / STEREO_FRAME_BYTES, sampleRate);
    for (let channel = 0; channel < 2; channel++) {
        const target = buffer.getChannelData(channel);
        for (let i = 0; i < target.length; i++) {
            const offset = i * STEREO_FRAME_BYTES + channel * 2;
            const signed =
                ((bytes.charCodeAt(offset) | (bytes.charCodeAt(offset + 1) << 8)) << 16) >> 16;
            target[i] = signed / 32768;
        }
    }
    return buffer;
}
