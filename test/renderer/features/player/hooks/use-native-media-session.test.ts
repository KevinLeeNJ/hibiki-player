// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { NativeMediaSessionHook } from '/@/renderer/features/player/hooks/use-native-media-session';
import { useSettingsStore } from '/@/renderer/store/settings.store';
import { MediaSessionAction, MediaSessionState } from '/@/shared/backend/media-session';
import { PlayerStatus, PlayerType } from '/@/shared/types/types';

type StoreSubscriber = {
    last: unknown;
    listener: () => void;
    selector: (state: {
        getCurrentSong: () => {
            _serverId: string;
            _uniqueId: string;
            album: string;
            artistName: string;
            duration: number;
            name: string;
        };
        player: { speed: number; status: PlayerStatus };
    }) => unknown;
};

const fixture = vi.hoisted(() => {
    const state = {
        actionListener: undefined as ((action: MediaSessionAction) => void) | undefined,
        artwork: vi.fn(),
        clockResyncListeners: new Set<() => void>(),
        nativeTimeMs: undefined as number | undefined,
        player: {
            mediaNext: vi.fn(),
            mediaPause: vi.fn(),
            mediaPlay: vi.fn(),
            mediaSeekToTimestamp: vi.fn(),
        },
        seekListeners: new Set<() => void>(),
        song: {
            _serverId: 'server',
            _uniqueId: 'first',
            album: 'Album',
            artistName: 'Artist',
            duration: 120_000,
            name: 'Song',
        },
        speed: 1,
        status: 'playing' as PlayerStatus,
        storeSubscribers: new Set<StoreSubscriber>(),
        sync: vi.fn<(state: MediaSessionState | null) => Promise<MediaSessionAction[]>>(),
    };
    const currentState = () => ({
        getCurrentSong: () => state.song,
        player: { speed: state.speed, status: state.status },
    });
    const notifyStoreSubscribers = () => {
        const snapshot = currentState();
        for (const sub of state.storeSubscribers) {
            const next = sub.selector(snapshot);
            if (!Object.is(next, sub.last)) {
                sub.last = next;
                sub.listener();
            }
        }
    };
    return Object.assign(state, { currentState, notifyStoreSubscribers });
});

vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        isDesktop: () => true,
    };
});
vi.mock('/@/renderer/features/player/hooks/native-media-artwork', () => ({
    loadNativeMediaArtwork: fixture.artwork,
}));
vi.mock('/@/renderer/events/event-emitter', () => ({
    eventEmitter: {
        off: (event: string, cb: () => void) => {
            if (event === 'PLAYER_SEEK_TO_TIMESTAMP') fixture.seekListeners.delete(cb);
        },
        on: (event: string, cb: () => void) => {
            if (event === 'PLAYER_SEEK_TO_TIMESTAMP') fixture.seekListeners.add(cb);
        },
    },
}));
vi.mock('/@/renderer/features/player/audio-player/native-playback-clock', () => ({
    nativePlaybackTimeMs: () => fixture.nativeTimeMs,
    subscribeNativePlaybackResync: (listener: () => void) => {
        fixture.clockResyncListeners.add(listener);
        return () => {
            fixture.clockResyncListeners.delete(listener);
        };
    },
}));
vi.mock('/@/renderer/features/player/context/player-context', () => ({
    usePlayer: () => fixture.player,
}));
vi.mock('/@/renderer/store', async () => ({
    ...(await import('/@/renderer/store/settings.store')),
    usePlayerStore: {
        getState: fixture.currentState,
        subscribe: (selector: StoreSubscriber['selector'], listener: () => void) => {
            const sub: StoreSubscriber = {
                last: selector(fixture.currentState()),
                listener,
                selector,
            };
            fixture.storeSubscribers.add(sub);
            return () => {
                fixture.storeSubscribers.delete(sub);
            };
        },
    },
    useTimestampStoreBase: { getState: () => ({ timestamp: 16 }) },
}));
vi.mock('/@/renderer/utils/logger', () => ({ logger: { debug: vi.fn(), warn: vi.fn() } }));

beforeEach(() => {
    vi.useFakeTimers();
    useSettingsStore.getState().actions.setSettings({
        playback: { mediaSession: true, preservePitch: true, type: PlayerType.LOCAL },
    });
    fixture.actionListener = undefined;
    fixture.artwork.mockReset().mockResolvedValue(undefined);
    fixture.clockResyncListeners.clear();
    fixture.nativeTimeMs = undefined;
    fixture.seekListeners.clear();
    fixture.song._uniqueId = 'first';
    fixture.song.duration = 120_000;
    fixture.speed = 1;
    fixture.status = PlayerStatus.PLAYING;
    fixture.storeSubscribers.clear();
    fixture.sync.mockReset().mockResolvedValue([]);
    vi.stubGlobal('api', {
        hostBridge: {
            mediaSession: {
                onAction: (listener: (action: MediaSessionAction) => void) => {
                    fixture.actionListener = listener;
                    return () => {
                        fixture.actionListener = undefined;
                    };
                },
                sync: fixture.sync,
            },
        },
        utils: { isMacOS: () => false, isWindows: () => true },
    });
});
afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

it('subscribes only to media controls and playback target', async () => {
    const render = vi.fn(NativeMediaSessionHook);
    const patch = (playback: {
        mediaSession?: boolean;
        preservePitch?: boolean;
        type?: PlayerType;
    }) => act(() => useSettingsStore.getState().actions.setSettings({ playback }));
    renderHook(render);
    await act(async () => {});
    expect(fixture.actionListener).toBeDefined();
    render.mockClear();
    patch({ preservePitch: false });
    expect(render).toHaveBeenCalledTimes(0);
    patch({ mediaSession: false });
    expect(render).toHaveBeenCalledTimes(1);
    expect(fixture.actionListener).toBeUndefined();
    patch({ mediaSession: true });
    expect(fixture.actionListener).toBeDefined();
    patch({ type: PlayerType.DLNA });
    expect(fixture.actionListener).toBeUndefined();
});

it('publishes Rust song and timeline without polling during steady playback', async () => {
    fixture.sync.mockResolvedValueOnce([{ position: 0, type: 'seek' }, { type: 'pause' }]);
    renderHook(NativeMediaSessionHook);
    await act(async () => {});
    expect(fixture.sync).toHaveBeenCalledWith({
        album: 'Album',
        artist: 'Artist',
        duration: 120,
        id: 'server/first',
        position: 16,
        rate: 1,
        status: 'playing',
        title: 'Song',
    });
    expect(fixture.player.mediaSeekToTimestamp).toHaveBeenCalledWith(0);
    expect(fixture.player.mediaPause).toHaveBeenCalledOnce();

    // Advancing 10 seconds during steady playback must not poll syncMediaSession.
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(fixture.sync).toHaveBeenCalledTimes(1);
});

it('syncs on discrete status, seek, speed, and track changes and handles pushed remote actions', async () => {
    renderHook(NativeMediaSessionHook);
    await act(async () => {});
    expect(fixture.sync).toHaveBeenCalledTimes(1);

    // The native audio listener can dispatch first. Its clock resync and the
    // status change should produce one Windows timeline update, not two.
    fixture.status = PlayerStatus.PAUSED;
    await act(async () => {
        fixture.notifyStoreSubscribers();
        fixture.clockResyncListeners.forEach((listener) => listener());
        expect(fixture.sync).toHaveBeenCalledTimes(1);
    });
    expect(fixture.sync).toHaveBeenCalledTimes(2);
    expect(fixture.sync).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'paused' }));

    // 2. Seek / clock resync
    fixture.nativeTimeMs = 42_500;
    await act(async () => {
        for (const cb of fixture.seekListeners) cb();
    });
    expect(fixture.sync).toHaveBeenCalledTimes(3);
    expect(fixture.sync).toHaveBeenLastCalledWith(expect.objectContaining({ position: 42.5 }));

    // 3. Speed change
    fixture.speed = 1.5;
    await act(async () => fixture.notifyStoreSubscribers());
    expect(fixture.sync).toHaveBeenCalledTimes(4);
    expect(fixture.sync).toHaveBeenLastCalledWith(expect.objectContaining({ rate: 1.5 }));

    // 4. Track change
    fixture.song._uniqueId = 'second';
    await act(async () => fixture.notifyStoreSubscribers());
    expect(fixture.sync).toHaveBeenCalledTimes(5);
    expect(fixture.sync).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'server/second' }));

    // Pushed remote actions execute immediately
    await act(async () => fixture.actionListener?.({ type: 'next' }));
    expect(fixture.player.mediaNext).toHaveBeenCalledWith(false);
});

it('ignores a seek returned after the queue has already committed another track', async () => {
    let respond: ((actions: MediaSessionAction[]) => void) | undefined;
    fixture.sync.mockImplementationOnce(
        () =>
            new Promise((resolve) => {
                respond = resolve;
            }),
    );
    renderHook(NativeMediaSessionHook);
    fixture.song._uniqueId = 'second';
    await act(async () => fixture.notifyStoreSubscribers());
    await act(async () => respond?.([{ position: 13, type: 'seek' }]));
    expect(fixture.player.mediaSeekToTimestamp).not.toHaveBeenCalled();
    expect(fixture.sync).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'server/second' }));
});

it('reconnects after transient Windows session registration failure', async () => {
    fixture.sync
        .mockRejectedValueOnce(new Error('Native media session unavailable'))
        .mockResolvedValueOnce([{ type: 'pause' }]);
    renderHook(NativeMediaSessionHook);
    await act(async () => {});
    await act(() => vi.advanceTimersByTimeAsync(1999));
    expect(fixture.sync).toHaveBeenCalledOnce();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(fixture.sync).toHaveBeenCalledTimes(2);
    expect(fixture.player.mediaPause).toHaveBeenCalledOnce();
});

it('publishes only the current song artwork once it is ready', async () => {
    let completeOld!: (value: string) => void;
    fixture.artwork
        .mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    completeOld = resolve;
                }),
        )
        .mockResolvedValueOnce('bmV3');
    renderHook(NativeMediaSessionHook);
    await act(async () => {});
    fixture.song._uniqueId = 'second';
    await act(async () => fixture.notifyStoreSubscribers());
    await act(async () => completeOld('b2xk'));
    await act(async () => {});
    expect(fixture.sync).toHaveBeenLastCalledWith(
        expect.objectContaining({
            artwork: 'bmV3',
            id: 'server/second',
        }),
    );
    expect(fixture.sync.mock.calls.some(([state]) => state?.artwork === 'b2xk')).toBe(false);
});

it('activates native media session on macOS', async () => {
    vi.stubGlobal('api', {
        hostBridge: {
            mediaSession: {
                onAction: (listener: (action: MediaSessionAction) => void) => {
                    fixture.actionListener = listener;
                    return () => {};
                },
                sync: fixture.sync,
            },
        },
        utils: { isMacOS: () => true, isWindows: () => false },
    });
    fixture.sync.mockResolvedValueOnce([{ type: 'next' }]);
    renderHook(NativeMediaSessionHook);
    await act(async () => {});
    expect(fixture.sync).toHaveBeenCalledWith(
        expect.objectContaining({
            id: 'server/first',
            status: 'playing',
            title: 'Song',
        }),
    );
    expect(fixture.player.mediaNext).toHaveBeenCalledWith(false);
});

it('converts millisecond song duration to seconds for native media session', async () => {
    fixture.song.duration = 253_300;
    renderHook(NativeMediaSessionHook);
    await act(async () => {});
    expect(fixture.sync).toHaveBeenCalledWith(
        expect.objectContaining({
            duration: 253.3,
        }),
    );
});
