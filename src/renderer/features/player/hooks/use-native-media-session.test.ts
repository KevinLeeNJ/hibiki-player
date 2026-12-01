// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { NativeMediaSessionHook } from './use-native-media-session';

import { MediaSessionAction, MediaSessionState } from '/@/shared/backend/media-session';
import { PlayerStatus, PlayerType } from '/@/shared/types/types';

const fixture = vi.hoisted(() => ({
    artwork: vi.fn(),
    enabled: true,
    player: { mediaNext: vi.fn(), mediaPause: vi.fn(), mediaSeekToTimestamp: vi.fn() },
    radio: false,
    song: {
        _serverId: 'server',
        _uniqueId: 'first',
        album: 'Album',
        artistName: 'Artist',
        duration: 120_000,
        name: 'Song',
    },
    sync: vi.fn<(state: MediaSessionState | null) => Promise<MediaSessionAction[]>>(),
}));
vi.mock('is-electron', () => ({ default: () => true }));
vi.mock('./native-media-artwork', () => ({ loadNativeMediaArtwork: fixture.artwork }));
vi.mock('/@/renderer/features/player/context/player-context', () => ({
    usePlayer: () => fixture.player,
}));
vi.mock('/@/renderer/features/radio/hooks/use-radio-player', () => ({
    useIsRadioActive: () => fixture.radio,
}));
vi.mock('/@/renderer/store', () => ({
    usePlaybackSettings: () => ({ mediaSession: fixture.enabled, type: PlayerType.LOCAL }),
    usePlayerStore: {
        getState: () => ({
            getCurrentSong: () => fixture.song,
            player: { status: PlayerStatus.PLAYING },
        }),
    },
    useTimestampStoreBase: { getState: () => ({ timestamp: 16 }) },
}));
vi.mock('/@/renderer/utils/logger', () => ({ logger: { debug: vi.fn(), warn: vi.fn() } }));

beforeEach(() => {
    vi.useFakeTimers();
    fixture.enabled = true;
    fixture.artwork.mockReset().mockResolvedValue(undefined);
    fixture.radio = false;
    fixture.song._uniqueId = 'first';
    fixture.song.duration = 120_000;
    fixture.sync.mockReset().mockResolvedValue([]);
    vi.stubGlobal('api', {
        hostBridge: { mediaSession: { sync: fixture.sync } },
        utils: { isMacOS: () => false, isWindows: () => true },
    });
});
afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

it('publishes Rust song and timeline, forwards zero seek and clears on radio handoff', async () => {
    fixture.sync.mockResolvedValueOnce([{ position: 0, type: 'seek' }, { type: 'pause' }]);
    const hook = renderHook(NativeMediaSessionHook);
    await act(async () => {});
    expect(fixture.sync).toHaveBeenCalledWith({
        album: 'Album',
        artist: 'Artist',
        duration: 120,
        id: 'server/first',
        position: 16,
        status: 'playing',
        title: 'Song',
    });
    expect(fixture.player.mediaSeekToTimestamp).toHaveBeenCalledWith(0);
    expect(fixture.player.mediaPause).toHaveBeenCalledOnce();
    fixture.radio = true;
    hook.rerender();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(fixture.sync).toHaveBeenLastCalledWith(null);
    expect(fixture.sync).toHaveBeenCalledTimes(2);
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
    await act(async () => respond?.([{ position: 13, type: 'seek' }]));
    expect(fixture.player.mediaSeekToTimestamp).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(250));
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

it('publishes only the current song artwork and sends it once per track', async () => {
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

    await act(() => vi.advanceTimersByTimeAsync(250));
    await act(async () => completeOld('b2xk'));
    await act(() => vi.advanceTimersByTimeAsync(250));
    expect(fixture.sync).toHaveBeenLastCalledWith(
        expect.objectContaining({
            artwork: 'bmV3',
            id: 'server/second',
        }),
    );
    expect(fixture.sync.mock.calls.some(([state]) => state?.artwork === 'b2xk')).toBe(false);

    await act(() => vi.advanceTimersByTimeAsync(250));
    expect(fixture.sync.mock.calls.at(-1)?.[0]?.artwork).toBeUndefined();
});

it('activates native media session on macOS', async () => {
    vi.stubGlobal('api', {
        hostBridge: { mediaSession: { sync: fixture.sync } },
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
