import { afterEach, expect, it, vi } from 'vitest';

import {
    createSilentAudioContext,
    NativeVisualizerInput,
} from '/@/renderer/features/visualizer/native-visualizer-input';
import { encodeVisualizerPacket } from '/@/shared/backend/visualizer-packet';

afterEach(() => vi.unstubAllGlobals());

it('requires a silent sink when creating an exclusive visualizer graph', () => {
    const close = vi.fn();
    const AudioContext = vi.fn(function () {
        return { close, sinkId: { type: 'none' } };
    });
    vi.stubGlobal('AudioContext', AudioContext);
    createSilentAudioContext();
    expect(AudioContext).toHaveBeenCalledWith({
        latencyHint: 'interactive',
        sinkId: { type: 'none' },
    });
    expect(close).not.toHaveBeenCalled();
});

it('closes the graph and signals a failure if Chromium ignores the silent sink', () => {
    const close = vi.fn();
    vi.stubGlobal(
        'AudioContext',
        vi.fn(function () {
            return { close, sinkId: '' };
        }),
    );
    expect(createSilentAudioContext).toThrow('Silent audio sink unavailable');
    expect(close).toHaveBeenCalledOnce();
});

it('feeds both PCM channels and flushes previously scheduled audio on seek', () => {
    const left = new Float32Array(1);
    const right = new Float32Array(1);
    const buffer = {
        duration: 1 / 48000,
        getChannelData: (channel: number) => (channel ? right : left),
    };
    const node = { connect: vi.fn() };
    const source = () => ({ connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn() });
    const first = source();
    const second = source();
    const context = {
        createBuffer: vi.fn(() => buffer),
        createBufferSource: vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second),
        createGain: vi.fn(() => node),
        currentTime: 10,
        destination: {},
        state: 'running',
    };
    const input = new NativeVisualizerInput(context as unknown as AudioContext);
    const chunk = { generation: 1, pcm: 'AIAAQA==', sampleRate: 48000 };
    input.push(chunk);
    expect(left[0]).toBe(-1);
    expect(right[0]).toBe(0.5);
    expect(context.createBuffer).toHaveBeenCalledWith(2, 1, 48000);
    expect(first.connect).toHaveBeenCalledWith(node);
    expect(first.start).toHaveBeenCalledWith(10.045);

    input.push({ ...chunk, generation: 2 });
    expect(first.stop).toHaveBeenCalledOnce();
    expect(first.disconnect).toHaveBeenCalledOnce();
    expect(second.start).toHaveBeenCalledWith(10.045);
});

it('decodes binary ArrayBuffer packets directly without base64', () => {
    const left = new Float32Array(1);
    const right = new Float32Array(1);
    const buffer = {
        duration: 1 / 48000,
        getChannelData: (channel: number) => (channel ? right : left),
    };
    const node = { connect: vi.fn() };
    const source = { connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn() };
    const context = {
        createBuffer: vi.fn(() => buffer),
        createBufferSource: vi.fn(() => source),
        createGain: vi.fn(() => node),
        currentTime: 5,
        destination: {},
        state: 'running',
    };
    const input = new NativeVisualizerInput(context as unknown as AudioContext);
    const pcm = new Int16Array([-32768, 16384]);
    const packet = encodeVisualizerPacket(3, 48000, new Uint8Array(pcm.buffer));
    input.pushBinary(packet);
    expect(left[0]).toBe(-1);
    expect(right[0]).toBe(0.5);
    expect(source.start).toHaveBeenCalledWith(5.045);
});

it('dispose only disconnects the destination edge and ignores InvalidAccessError', () => {
    const buffer = {
        duration: 1 / 48000,
        getChannelData: () => new Float32Array(1),
    };
    const node = { connect: vi.fn(), disconnect: vi.fn() };
    const source = { connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn() };
    const destination = { id: 'dest' };
    const context = {
        createBuffer: vi.fn(() => buffer),
        createBufferSource: vi.fn(() => source),
        createGain: vi.fn(() => node),
        currentTime: 1,
        destination,
        state: 'running',
    };

    const input = new NativeVisualizerInput(context as unknown as AudioContext);
    input.push({ generation: 1, pcm: 'AIAAQA==', sampleRate: 48000 });

    input.dispose();
    expect(source.stop).toHaveBeenCalledOnce();
    expect(source.disconnect).toHaveBeenCalledOnce();
    expect(node.disconnect).toHaveBeenCalledWith(destination);

    node.disconnect.mockImplementationOnce(() => {
        throw new DOMException(
            "Failed to execute 'disconnect' on 'AudioNode': the given destination is not connected.",
            'InvalidAccessError',
        );
    });
    expect(() => input.dispose()).not.toThrow();
});

it('mutes destination output via a zero-gain node when running without a silent sink (WebKit)', () => {
    const tapNode = { connect: vi.fn(), disconnect: vi.fn() };
    const muteNode = { connect: vi.fn(), disconnect: vi.fn(), gain: { value: 1 } };
    const destination = { id: 'dest' };
    const context = {
        createGain: vi.fn().mockReturnValueOnce(tapNode).mockReturnValueOnce(muteNode),
        destination,
    };

    const input = new NativeVisualizerInput(context as unknown as AudioContext, true);
    expect(muteNode.gain.value).toBe(0);
    expect(tapNode.connect).toHaveBeenCalledWith(muteNode);
    expect(muteNode.connect).toHaveBeenCalledWith(destination);

    input.dispose();
    expect(tapNode.disconnect).toHaveBeenCalledWith(muteNode);
    expect(muteNode.disconnect).toHaveBeenCalledWith(destination);
});
