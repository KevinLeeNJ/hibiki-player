import type { AudioCommand, AudioSnapshot } from '/@/shared/backend/audio';
import type { AudioBackendEvent } from '/@/shared/backend/protocol';

// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
    commands: [] as AudioCommand[],
    eventListeners: new Set<(event: AudioBackendEvent) => void>(),
    listeners: new Set<() => void>(),
    nextSong: undefined as
        | undefined
        | { _serverId: string; _uniqueId: string; duration: number; gain?: { album: number } },
    player: {
        crossfadeDuration: 5,
        crossfadeStyle: 'equalPower',
        muted: false,
        pauseOnNextSongEnd: false,
        repeat: 'none',
        speed: 1,
        status: 'playing',
        transitionType: 'gapless',
        volume: 80,
    },
    snapshotEndpointEmpty: 0,
    snapshotError: null as null | string,
    snapshotOutput: undefined as AudioSnapshot['output'],
    snapshotUnderruns: null as null | number,
    song: {
        _serverId: 'server',
        _uniqueId: 'song-a',
        duration: 100,
        gain: { track: -7 },
        peak: { track: 0.9 },
    },
    speedListeners: new Set<(value: { speed: number }) => void>(),
    statusListeners: new Set<(value: { status: string }) => void>(),
    timestamp: 0,
}));

vi.mock('i18next', () => ({ default: { t: (key: string) => key }, t: (key: string) => key }));
vi.mock('/@/renderer/features/player/audio-player/hooks/use-stream-url', () => ({
    getPlaybackSource: async () => 'https://music/audio',
}));
vi.mock('/@/renderer/features/player/audio-player/native-device', () => ({
    initializeNativeDevice: async () => {},
}));
vi.mock('/@/renderer/features/player/audio-player/native-playback-clock', () => ({
    clearNativePlaybackClock: vi.fn(),
    freezeNativePlaybackClock: vi.fn(),
    nativePlaybackRunning: vi.fn(() => true),
    nativePlaybackTimeMs: vi.fn(() => undefined),
    resumeNativePlaybackClock: vi.fn(),
    seekNativePlaybackClock: vi.fn(),
    setNativePlaybackSpeed: vi.fn(),
    subscribeNativePlaybackRunning: vi.fn(() => () => {}),
    updateNativePlaybackClock: vi.fn(),
}));
vi.mock('/@/renderer/store', async () => {
    const { useSyncExternalStore } = await import('react');
    const { createWithEqualityFn } = await import('zustand/traditional');
    const useSettingsStore = createWithEqualityFn(() => ({
        general: { playerbarSlider: { type: 'slider' } },
        playback: {
            audioFadeOnStatusChange: false,
            compressor: { enabled: false },
            equalizer: { enabled: false },
            mpvProperties: {
                audioExclusiveMode: 'no',
                audioSampleRateHz: 0,
                replayGainMode: 'track',
            },
            nativeAudioDeviceId: 'dac',
            preservePitch: true,
            scrobble: { streamingEnabled: true },
            transcode: {},
            type: 'local',
        },
    }));
    const state = () => ({
        getCurrentSong: () => fixture.song,
        mediaAutoNext: () => {
            fixture.timestamp = 0;
        },
        mediaPause: () => {
            fixture.player.status = 'paused';
            fixture.listeners.forEach((listener) => listener());
        },
        player: fixture.player,
    });
    const subscribe = (listener: () => void) => {
        fixture.listeners.add(listener);
        return () => {
            fixture.listeners.delete(listener);
        };
    };
    return {
        PlayerbarSliderType: { WAVEFORM: 'waveform' },
        setTimestamp: (timestamp: number) => {
            fixture.timestamp = timestamp;
        },
        subscribePlayerMute: () => () => {},
        subscribePlayerSpeed: (listener: (value: { speed: number }) => void) => {
            fixture.speedListeners.add(listener);
            return () => fixture.speedListeners.delete(listener);
        },
        subscribePlayerStatus: (listener: (value: { status: string }) => void) => {
            fixture.statusListeners.add(listener);
            return () => fixture.statusListeners.delete(listener);
        },
        subscribePlayerVolume: () => () => {},
        subscribeQueueCleared: () => () => {},
        useFullScreenPlayerStore: { getState: () => ({ expanded: false }) },
        usePlayerData: () => ({
            currentSong: fixture.song,
            nextSong: fixture.nextSong,
            status: fixture.player.status,
        }),
        usePlayerStore: Object.assign(
            (selector: (value: ReturnType<typeof state>) => unknown) =>
                useSyncExternalStore(subscribe, () => selector(state())),
            { getState: state },
        ),
        useSettingsStore,
        useTimestampStoreBase: { getState: () => ({ timestamp: fixture.timestamp }) },
    };
});
vi.mock('/@/renderer/utils/logger', () => ({
    logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock('/@/shared/components/toast/toast', () => ({ toast: { error: vi.fn() } }));

import {
    clearAudioFeatures,
    restoreAudioFeatures,
} from '/@/renderer/features/player/audio-player/audio-features';
import {
    nativePlaybackTimeMs,
    setNativePlaybackSpeed,
    subscribeNativePlaybackRunning,
    updateNativePlaybackClock,
} from '/@/renderer/features/player/audio-player/native-playback-clock';
import { RustPlayer } from '/@/renderer/features/player/audio-player/rust-player';
import {
    getLiveWaveform,
    publishLiveWaveform,
    resetWaveformCacheForTests,
    resolveWaveformCacheKey,
} from '/@/renderer/features/player/audio-player/waveform-cache';
import { useSettingsStore } from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';

const configureTransitions = () =>
    fixture.commands.flatMap((command) =>
        command.method === 'configure' ? [command.params.transition] : [],
    );

const pushCurrentSnapshot = (overrides: Partial<AudioSnapshot> = {}) => {
    const load = fixture.commands.findLast((command) => command.method === 'load');
    const snapshot: AudioSnapshot = {
        buffering: false,
        duration: 100,
        ended: false,
        endpointBufferEmpty: fixture.snapshotEndpointEmpty,
        error: fixture.snapshotError,
        instanceId: load?.method === 'load' ? load.params.track.instanceId : null,
        output: fixture.snapshotOutput,
        outputLatencyMs: 10,
        paused: false,
        position: 31,
        queueRevision: load?.method === 'load' ? load.params.track.queueRevision : 0,
        sampleRate: 48000,
        underruns: fixture.snapshotUnderruns ?? 0,
        ...overrides,
    };
    act(() => {
        for (const listener of fixture.eventListeners) {
            listener({ snapshot, type: 'audioStateChanged' });
        }
    });
};

beforeEach(() => {
    fixture.commands.length = 0;
    fixture.eventListeners.clear();
    fixture.nextSong = undefined;
    useSettingsStore.setState(useSettingsStore.getInitialState());
    fixture.snapshotError = null;
    fixture.snapshotEndpointEmpty = 0;
    fixture.snapshotOutput = undefined;
    fixture.snapshotUnderruns = null;
    vi.mocked(logger.warn).mockClear();
    vi.mocked(logger.info).mockClear();
    fixture.timestamp = 0;
    fixture.player.status = 'playing';
    fixture.player.speed = 1;
    fixture.player.transitionType = 'gapless';
    fixture.player.crossfadeDuration = 5;
    (window as unknown as { api: unknown }).api = {
        hostBridge: {
            audio: {
                command: async (command: AudioCommand) => {
                    fixture.commands.push(command);
                },
                onEvent: (listener: (event: AudioBackendEvent) => void) => {
                    fixture.eventListeners.add(listener);
                    return () => {
                        fixture.eventListeners.delete(listener);
                    };
                },
                snapshot: async () => {
                    throw new Error('snapshot polling must not be called');
                },
            },
        },
    };
});

it('dispatches pause and resume before a render across library, online and library playback', async () => {
    const original = fixture.song;
    const view = render(<RustPlayer />);
    try {
        let loads = 0;
        for (const server of ['server', 'online:wy', 'server']) {
            fixture.song = { ...original, _serverId: server, _uniqueId: String(++loads) };
            view.rerender(<RustPlayer />);
            await waitFor(() => expect(fixture.commands.at(-1)?.method).toBe('setPaused'));
            fixture.commands.length = 0;
            for (const status of ['paused', 'playing']) {
                fixture.player.status = status;
                fixture.statusListeners.forEach((listener) => listener({ status }));
            }
            expect(fixture.commands).toEqual([
                { method: 'setPaused', params: { paused: true } },
                { method: 'setPaused', params: { paused: false } },
            ]);
            fixture.commands.length = 0;
        }
    } finally {
        view.unmount();
        fixture.song = original;
    }
});

it.each(['gapless', 'crossfade', 'smart'])(
    'uses the first %s snapshot without waiting for a heartbeat',
    async (mode) => {
        fixture.player.transitionType = mode;
        fixture.nextSong = { _serverId: 'server', _uniqueId: 'song-b', duration: 80000 };
        render(<RustPlayer />);
        const prepared = () => fixture.commands.find((c) => c.method === 'prepareNext');
        await waitFor(() => expect(prepared()?.params.track).toBeTruthy());
        const instanceId = prepared()!.params.track!.instanceId;
        const position = mode === 'gapless' ? 0.04 : 3.75;
        pushCurrentSnapshot({ instanceId, position });
        expect(fixture.timestamp).toBe(position);
        expect(updateNativePlaybackClock).toHaveBeenLastCalledWith(
            expect.objectContaining({ instanceId, position }),
            1,
        );
        pushCurrentSnapshot();
        expect(fixture.timestamp).toBe(position);
    },
);

it('updates elapsed time at the next media second after a mid-tick track change', async () => {
    vi.useFakeTimers();
    try {
        const clock = vi.mocked(nativePlaybackTimeMs);
        clock.mockReturnValueOnce(undefined).mockReturnValueOnce(820).mockReturnValueOnce(1000);
        render(<RustPlayer />);
        await vi.advanceTimersByTimeAsync(1000);
        expect(fixture.timestamp).toBe(0.82);
        await vi.advanceTimersByTimeAsync(180);
        expect(fixture.timestamp).toBe(1);
    } finally {
        cleanup();
        vi.useRealTimers();
    }
});

it('logs mid-track buffer underruns with position and throttles repeated warnings', async () => {
    fixture.snapshotUnderruns = 2;
    render(<RustPlayer />);
    await waitFor(() => expect(fixture.commands.some((c) => c.method === 'load')).toBe(true));
    pushCurrentSnapshot();
    await waitFor(() => {
        expect(logger.warn).toHaveBeenCalledWith('Native playback buffer underrun', {
            endpointBufferEmpty: 0,
            lowEndpointPadding: 0,
            maxCallbackGapMs: 0,
            positionSeconds: 31,
            recoveries: 0,
            sampleRate: 48000,
            underruns: 2,
        });
    });
    fixture.snapshotUnderruns = 3;
    fixture.timestamp = 0;
    pushCurrentSnapshot();
    await waitFor(() => expect(fixture.timestamp).toBe(31));
    expect(logger.warn).toHaveBeenCalledTimes(1);
});

it('reports an empty WASAPI endpoint even when decoded PCM is available', async () => {
    fixture.snapshotEndpointEmpty = 2;
    render(<RustPlayer />);
    await waitFor(() => expect(fixture.commands.some((c) => c.method === 'load')).toBe(true));
    pushCurrentSnapshot();
    await waitFor(() => {
        expect(logger.warn).toHaveBeenCalledWith('WASAPI endpoint buffer empty', {
            endpointBufferEmpty: 2,
            lowEndpointPadding: 0,
            maxCallbackGapMs: 0,
            positionSeconds: 31,
            recoveries: 0,
            sampleRate: 48000,
            underruns: 0,
        });
    });
});

it('logs which shared backend actually opened and its endpoint buffer', async () => {
    fixture.snapshotOutput = { backend: 'cpalShared', endpointBufferFrames: 2880 };
    render(<RustPlayer />);
    await waitFor(() => expect(fixture.commands.some((c) => c.method === 'load')).toBe(true));
    pushCurrentSnapshot();
    await waitFor(() => {
        expect(logger.info).toHaveBeenCalledWith('Native audio output configured', {
            backend: 'cpalShared',
            endpointBufferFrames: 2880,
            endpointBufferMs: 60,
            sampleRate: 48000,
        });
    });
    fixture.timestamp = 0;
    pushCurrentSnapshot();
    await waitFor(() => expect(fixture.timestamp).toBe(31));
    expect(logger.info).toHaveBeenCalledTimes(1);
});

afterEach(() => {
    cleanup();
    fixture.listeners.clear();
});

it('only renders and configures the engine for audio changes', async () => {
    const onRender = vi.fn();
    render(
        <Profiler id="player" onRender={onRender}>
            <RustPlayer />
        </Profiler>,
    );
    await waitFor(() => expect(configureTransitions().length).toBeGreaterThan(0));
    const initial = configureTransitions().length;
    onRender.mockClear();
    const playback = useSettingsStore.getState().playback;
    act(() =>
        useSettingsStore.setState({
            playback: { ...playback, scrobble: { ...playback.scrobble, streamingEnabled: false } },
        }),
    );
    expect([onRender.mock.calls.length, configureTransitions().length - initial]).toEqual([0, 0]);

    act(() =>
        useSettingsStore.setState(({ playback }) => ({
            playback: {
                ...playback,
                mpvProperties: { ...playback.mpvProperties, replayGainMode: 'auto' },
            },
        })),
    );
    expect(onRender).toHaveBeenCalledTimes(1);
    expect(configureTransitions()).toHaveLength(initial + 1);
    expect(fixture.commands.at(-1)).toMatchObject({
        method: 'configure',
        params: { replayGain: { mode: 'auto' } },
    });
});

it('re-configures the native engine when transition settings change mid-playback', async () => {
    render(<RustPlayer />);
    await waitFor(() => {
        expect(configureTransitions().at(-1)?.mode).toBe('gapless');
    });

    act(() => {
        fixture.player.transitionType = 'crossfade';
        fixture.player.crossfadeDuration = 8;
        for (const listener of fixture.listeners) listener();
    });

    await waitFor(() => {
        const last = configureTransitions().at(-1);
        expect(last?.mode).toBe('crossfade');
        expect(last?.crossfadeDuration).toBe(8);
    });
});

it('switching to none mid-playback cancels the prefetch and re-configures', async () => {
    fixture.nextSong = { _serverId: 'server', _uniqueId: 'song-b', duration: 80 };
    render(<RustPlayer />);
    const preparedTracks = () =>
        fixture.commands.flatMap((command) =>
            command.method === 'prepareNext' ? [command.params.track] : [],
        );
    await waitFor(() => {
        expect(preparedTracks().some((track) => track !== null)).toBe(true);
    });

    act(() => {
        fixture.player.transitionType = 'none';
        for (const listener of fixture.listeners) listener();
    });

    await waitFor(() => {
        expect(configureTransitions().at(-1)?.mode).toBe('none');
        expect(preparedTracks().at(-1)).toBeNull();
    });
});

it('keeps cached peaks but accepts the smart preview features for the matching instance', async () => {
    const original = fixture.song.duration;
    try {
        fixture.song.duration = 120000;
        fixture.player.transitionType = 'smart';
        render(<RustPlayer />);
        await waitFor(() =>
            expect(fixture.commands.find((c) => c.method === 'load')).toMatchObject({
                params: { track: { analysis: 'preview', waveformPreview: true } },
            }),
        );
        const load = fixture.commands.find((c) => c.method === 'load');
        if (load?.method !== 'load') throw new Error('missing load');
        const instanceId = load.params.track.instanceId;
        const key = resolveWaveformCacheKey(instanceId)!;
        expect(key).toBeTruthy();
        const peaks = Array(256).fill(7);
        publishLiveWaveform(key, peaks, true);
        const features = {
            bpm: 120,
            chroma: Array(12).fill(0),
            confidence: 0.8,
            dynamics: 0.4,
            energy: 0.3,
            introEnergy: 0.3,
            introMs: 40,
            onsets: [],
            outroEnergy: 0.1,
            outroMs: 500,
            rhythm: Array(8).fill(0),
            stepMs: 40 as const,
            timbre: Array(8).fill(0),
        };
        act(() => {
            for (const send of fixture.eventListeners) {
                send({
                    features,
                    instanceId,
                    partial: false,
                    peaks: Array(256).fill(9),
                    type: 'waveformReady',
                });
            }
        });
        expect(getLiveWaveform(key)).toEqual(peaks);
        expect(await restoreAudioFeatures(key)).toEqual(features);
    } finally {
        fixture.song.duration = original;
        resetWaveformCacheForTests();
        await clearAudioFeatures();
    }
});

it('sends ReplayGain tags for both the current and the prepared track', async () => {
    fixture.nextSong = {
        _serverId: 'server',
        _uniqueId: 'song-b',
        duration: 80,
        gain: { album: -5 },
    };
    render(<RustPlayer />);
    await waitFor(() => {
        expect(fixture.commands.find(({ method }) => method === 'load')).toMatchObject({
            params: {
                settings: { replayGain: { mode: 'track' } },
                track: { replayGain: { trackGain: -7, trackPeak: 0.9 } },
            },
        });
        expect(fixture.commands.find(({ method }) => method === 'prepareNext')).toMatchObject({
            params: { track: { replayGain: { albumGain: -5 } } },
        });
    });
});

it('reloads the paused track at the last position when Play follows an output recovery timeout', async () => {
    const { rerender } = render(<RustPlayer />);
    const loads = () => fixture.commands.filter((command) => command.method === 'load');
    await waitFor(() => expect(loads()).toHaveLength(1));
    fixture.snapshotError = 'Audio output could not be recovered. Check the selected device.';
    pushCurrentSnapshot();
    await waitFor(() => expect(fixture.commands.at(-1)?.method).toBe('stop'));
    expect(logger.error).toHaveBeenCalledWith('Rust playback failed', {
        message: fixture.snapshotError,
    });
    expect(fixture.player.status).toBe('paused');
    expect(fixture.timestamp).toBe(31);
    rerender(<RustPlayer />);

    act(() =>
        useSettingsStore.setState(({ playback }) => ({
            playback: { ...playback, nativeAudioDeviceId: 'default' },
        })),
    );
    fixture.snapshotError = null;
    act(() => {
        fixture.player.status = 'playing';
        rerender(<RustPlayer />);
    });

    await waitFor(() => expect(loads()).toHaveLength(2));
    expect(loads()[1].params).toMatchObject({
        paused: false,
        settings: { deviceId: 'default' },
        start: 31,
    });
    expect(loads()[1].params.track.instanceId).not.toBe(loads()[0].params.track.instanceId);
});

it('keeps engine and clock subscriptions across tracks and releases them on unmount', async () => {
    const unsubscribeClock = vi.fn();
    vi.mocked(subscribeNativePlaybackRunning).mockClear().mockReturnValue(unsubscribeClock);
    const onEventSpy = vi.fn((listener: (event: AudioBackendEvent) => void) => {
        fixture.eventListeners.add(listener);
        return () => {
            fixture.eventListeners.delete(listener);
        };
    });
    (
        window as unknown as {
            api: { hostBridge: { audio: { onEvent: typeof onEventSpy } } };
        }
    ).api.hostBridge.audio.onEvent = onEventSpy;

    const { rerender, unmount } = render(<RustPlayer />);
    const loads = () => fixture.commands.filter((command) => command.method === 'load');
    await waitFor(() => expect(loads()).toHaveLength(1));
    expect(onEventSpy).toHaveBeenCalledTimes(1);

    // Switch to another track while actively playing.
    act(() => {
        fixture.song = {
            _serverId: 'server',
            _uniqueId: 'song-b',
            duration: 120,
            gain: { track: -5 },
            peak: { track: 0.8 },
        };
        rerender(<RustPlayer />);
    });

    await waitFor(() => expect(loads()).toHaveLength(2));
    // Must not tear down and re-subscribe onEvent on track switches.
    expect(onEventSpy).toHaveBeenCalledTimes(1);
    expect(fixture.eventListeners.size).toBe(1);

    pushCurrentSnapshot();
    expect(fixture.timestamp).toBe(31);
    expect(subscribeNativePlaybackRunning).toHaveBeenCalledTimes(1);
    expect(unsubscribeClock).not.toHaveBeenCalled();

    unmount();
    expect(fixture.eventListeners.size).toBe(0);
    expect(unsubscribeClock).toHaveBeenCalledTimes(1);
    const second = render(<RustPlayer />);
    expect(fixture.eventListeners.size).toBe(1);
    expect(subscribeNativePlaybackRunning).toHaveBeenCalledTimes(2);
    second.unmount();
    expect(fixture.eventListeners.size).toBe(0);
    expect(unsubscribeClock).toHaveBeenCalledTimes(2);
});

it('sends each live speed change to the native session and clock without restarting', async () => {
    const { unmount } = render(<RustPlayer />);
    await waitFor(() => expect(configureTransitions().length).toBeGreaterThan(0));
    fixture.commands.length = 0;
    for (const speed of [1.5, 0.75, 1]) {
        fixture.player.speed = speed;
        fixture.speedListeners.forEach((listener) => listener({ speed }));
        expect(setNativePlaybackSpeed).toHaveBeenLastCalledWith(speed);
        expect(fixture.commands.splice(0)).toMatchObject([
            { method: 'configure', params: { speed } },
        ]);
    }
    unmount();
    expect(fixture.speedListeners.size).toBe(0);
});
