// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { DlnaPlayerEngine } from '/@/renderer/features/player/audio-player/engine/dlna-player-engine';
import { usePlayerStore, useSettingsStore } from '/@/renderer/store';
import { PlayerStatus } from '/@/shared/types/types';

type Connect = (event: unknown, info: { position: number; uri: string }) => Promise<void>;
const fixture = vi.hoisted(() => {
    const listeners = new Set<unknown>();
    const subscribe = (callback: unknown) => {
        listeners.add(callback);
        return () => listeners.delete(callback);
    };
    return {
        connect: undefined as Connect | undefined,
        getPosition: vi.fn<() => Promise<number>>(),
        getSongUrl: vi.fn<() => Promise<string>>(),
        listeners,
        mediaPlay: vi.fn(),
        playUrl: vi.fn(),
        prepareSpeedFile: vi.fn(),
        setTimestamp: vi.fn(),
        subscribe,
    };
});

vi.mock('/@/renderer/api', () => ({ api: { controller: { getImageUrl: vi.fn() } } }));
vi.mock('/@/renderer/features/player/audio-player/hooks/use-player-events', () => ({
    usePlayerEvents: vi.fn(),
}));
vi.mock('/@/renderer/features/player/audio-player/hooks/use-stream-url', () => ({
    getSongUrl: fixture.getSongUrl,
}));
vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        dlnaPlayer: {
            getPosition: fixture.getPosition,
            mute: vi.fn(),
            playUrl: fixture.playUrl,
            prepareSpeedFile: fixture.prepareSpeedFile,
            volume: vi.fn(),
        },
        dlnaPlayerListener: {
            rendererCurrentTime: fixture.subscribe,
            rendererDlnaConnectPlayback: (callback: Connect) => {
                fixture.connect = callback;
                return fixture.subscribe(callback);
            },
            rendererDlnaPrevTrack: fixture.subscribe,
            rendererDlnaTrackEnded: fixture.subscribe,
            rendererDlnaTransportState: fixture.subscribe,
            rendererDlnaVolume: fixture.subscribe,
        },
    }),
    isDesktop: () => true,
}));
vi.mock('/@/renderer/store', async () => {
    const { subscribeWithSelector } = await import('zustand/middleware');
    const { create } = await import('zustand');
    const { createStore } = await import('zustand/vanilla');
    const song = { _uniqueId: 'one', id: 'one', suffix: 'opus' };
    return {
        usePlayerActions: () => ({
            mediaPlay: fixture.mediaPlay,
            setTimestamp: fixture.setTimestamp,
        }),
        usePlayerStore: createStore(
            subscribeWithSelector(() => ({
                getPlayerData: () => ({ currentSong: song }),
                getQueue: () => ({ items: [song] }),
                player: { speed: 1, status: 'paused' },
            })),
        ),
        useSettingsStore: create(
            subscribeWithSelector(() => ({
                playback: { preservePitch: true, transcode: {} },
            })),
        ),
    };
});

const uri = 'https://example.test/one.flac';
const connect = (position: number) => fixture.connect!(null, { position, uri });
function mount() {
    return render(
        <DlnaPlayerEngine
            isMuted={false}
            onEnded={vi.fn()}
            playerRef={{ current: null }}
            playerStatus={PlayerStatus.PAUSED}
            volume={50}
        />,
    );
}

beforeEach(() => {
    useSettingsStore.setState(useSettingsStore.getInitialState());
    usePlayerStore.setState(usePlayerStore.getInitialState());
    vi.useFakeTimers();
    fixture.getSongUrl.mockResolvedValue(uri);
});
afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.clearAllMocks();
});

it('ignores an earlier device resolving its URI after the new device or disconnect', async () => {
    const { unmount } = mount();
    expect(fixture.listeners.size).toBe(6);
    const first = Promise.withResolvers<string>();
    fixture.getSongUrl.mockReturnValueOnce(first.promise);
    const late = connect(42);
    await connect(10);
    first.resolve(uri);
    await late;
    expect(fixture.setTimestamp.mock.calls).toEqual([[10]]);

    const last = Promise.withResolvers<string>();
    fixture.getSongUrl.mockResolvedValueOnce(uri).mockReturnValueOnce(last.promise);
    expect(vi.getTimerCount()).toBe(1);
    const pending = connect(24);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(0);
    unmount();
    last.resolve(uri);
    await pending;
    expect(fixture.setTimestamp.mock.calls).toEqual([[10]]);
    expect(fixture.listeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(fixture.playUrl).not.toHaveBeenCalled();
    expect(fixture.mediaPlay).not.toHaveBeenCalled();
});

it('applies speed and pitch to the current device only', async () => {
    const { unmount } = mount();
    await connect(12);
    const pending = Promise.withResolvers<number>();
    fixture.getPosition.mockReturnValueOnce(pending.promise).mockResolvedValue(5);
    const setPitch = (preservePitch: boolean) =>
        useSettingsStore.setState(({ playback }) => ({
            playback: { ...playback, preservePitch },
        }));
    setPitch(false);
    expect(fixture.getPosition).not.toHaveBeenCalled();
    usePlayerStore.setState(({ player }) => ({ player: { ...player, speed: 2 } }));
    expect(fixture.getPosition).toHaveBeenCalledTimes(1);
    await connect(18);
    pending.resolve(12);
    await vi.advanceTimersByTimeAsync(0);
    expect(fixture.prepareSpeedFile).not.toHaveBeenCalled();
    setPitch(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(fixture.prepareSpeedFile).toHaveBeenCalledExactlyOnceWith({
        offset: 0,
        preservePitch: true,
        speed: 2,
        url: uri,
    });
    unmount();
    setPitch(false);
    expect(fixture.getPosition).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
});
