import { afterEach, expect, it, vi } from 'vitest';

import { AudioCommand } from '/@/shared/backend/audio';

const fixture = vi.hoisted(() => ({
    callbacks: {} as Record<string, (event?: { status: string } | { timestamp: number }) => void>,
    cleanups: [] as (() => void)[],
    commands: [] as AudioCommand[],
    song: { _serverId: 'server', _uniqueId: 'only-song', duration: 100 },
    status: 'playing',
    timestamp: 0,
    url: vi.fn(async () => 'https://music/audio'),
}));

vi.mock('react', () => ({
    useEffect: (effect: () => (() => void) | void) => {
        const cleanup = effect();
        if (cleanup) fixture.cleanups.push(cleanup);
    },
    useRef: <T>(initialValue: T) => ({ current: initialValue }),
}));
vi.mock('i18next', () => ({
    default: { t: (key: string) => key },
    t: (key: string) => key,
}));
vi.mock('/@/renderer/features/player/audio-player/hooks/use-player-events', () => ({
    usePlayerEvents: (callbacks: typeof fixture.callbacks) => {
        fixture.callbacks = callbacks;
    },
}));
vi.mock('/@/renderer/features/player/audio-player/hooks/use-stream-url', () => ({
    getPlaybackSource: fixture.url,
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
vi.mock('/@/renderer/store', () => {
    const settings = () => ({
        general: { playerbarSlider: { type: 'slider' } },
        playback: {
            compressor: { enabled: false },
            equalizer: { enabled: false },
            mpvProperties: { audioExclusiveMode: 'no', audioSampleRateHz: 0 },
            transcode: {},
        },
    });
    const state = () => ({
        getCurrentSong: () => fixture.song,
        player: {
            muted: true,
            pauseOnNextSongEnd: false,
            repeat: 'none',
            speed: 1,
            status: fixture.status,
            volume: 0,
        },
    });
    return {
        PlayerbarSliderType: { WAVEFORM: 'waveform' },
        setTimestamp: vi.fn(),
        useFullScreenPlayerStore: { getState: () => ({ expanded: false }) },
        usePlayerData: () => ({ currentSong: fixture.song, status: fixture.status }),
        usePlayerStore: Object.assign(
            (selector: (value: ReturnType<typeof state>) => unknown) => selector(state()),
            { getState: state },
        ),
        useSettingsStore: Object.assign(
            (selector: (value: ReturnType<typeof settings>) => unknown) => selector(settings()),
            { getState: settings },
        ),
        useTimestampStoreBase: { getState: () => ({ timestamp: fixture.timestamp }) },
    };
});
vi.mock('/@/renderer/utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn() } }));
vi.mock('/@/shared/components/toast/toast', () => ({ toast: { error: vi.fn() } }));

import { seekNativePlaybackClock } from '/@/renderer/features/player/audio-player/native-playback-clock';
import { RustPlayer } from '/@/renderer/features/player/audio-player/rust-player';

afterEach(() => {
    for (const cleanup of fixture.cleanups.splice(0)) cleanup();
    vi.unstubAllGlobals();
});

it('reuses the loaded song after next reaches the end of a one-song queue without snapshot polling', async () => {
    const snapshot = vi.fn(async () => ({ instanceId: null, queueRevision: 0 }));
    vi.stubGlobal('window', {
        api: {
            hostBridge: {
                audio: {
                    command: async (command: AudioCommand) => {
                        fixture.commands.push(command);
                    },
                    onEvent: () => () => {},
                    snapshot,
                },
            },
        },
    });
    RustPlayer();
    await vi.waitFor(() => expect(fixture.commands.at(-1)?.method).toBe('setPaused'));
    expect(snapshot).not.toHaveBeenCalled();
    const initial = fixture.commands.find((command) => command.method === 'load');
    expect(initial).toBeDefined();
    expect(fixture.url).toHaveBeenCalledWith(fixture.song, {});

    // No render, effect flush or command acknowledgment between these inputs.
    fixture.commands.length = 0;
    fixture.callbacks.onPlayerStatus({ status: 'paused' });
    fixture.callbacks.onPlayerStatus({ status: 'playing' });
    expect(fixture.commands).toEqual([
        { method: 'setPaused', params: { paused: true } },
        { method: 'setPaused', params: { paused: false } },
    ]);

    // Queue-end next resets the timestamp, seeks, then emits PLAYER_STOP. The engine has to be
    // paused before it returns to the start, or the opening would be heard.
    fixture.commands.length = 0;
    fixture.status = 'stopped';
    fixture.callbacks.onPlayerSeekToTimestamp({ timestamp: 0 });
    expect(fixture.commands.slice(0, 2)).toEqual([
        { method: 'setPaused', params: { paused: true } },
        { method: 'seek', params: { position: 0 } },
    ]);
    expect(seekNativePlaybackClock).toHaveBeenCalledWith(0, 1);
    fixture.callbacks.onPlayerStop();
    await vi.waitFor(() =>
        expect(fixture.commands.at(-1)).toEqual({
            method: 'setPaused',
            params: { paused: true },
        }),
    );

    // Toggle from STOPPED emits PLAYER_PLAY for the same queue entry.
    fixture.commands.length = 0;
    fixture.status = 'playing';
    fixture.callbacks.onPlayerPlay();
    await vi.waitFor(() =>
        expect(fixture.commands).toEqual([
            { method: 'seek', params: { position: 0 } },
            { method: 'setPaused', params: { paused: false } },
        ]),
    );
    expect(fixture.url).toHaveBeenCalledOnce();

    // Repeat-one and double-clicking the same queue entry reuse it too.
    fixture.commands.length = 0;
    fixture.callbacks.onPlayerRepeated();
    await vi.waitFor(() => expect(fixture.commands).toHaveLength(2));
    expect(fixture.commands[0]).toEqual({ method: 'seek', params: { position: 0 } });
    expect(fixture.url).toHaveBeenCalledOnce();
});
