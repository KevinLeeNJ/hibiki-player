// @vitest-environment jsdom
import { render, renderHook } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { eventEmitter } from '/@/renderer/events/event-emitter';
import {
    invokeScrobbleForceSubmit,
    ScrobbleHook,
    useScrobble,
} from '/@/renderer/features/player/hooks/use-scrobble';
import { QueueSong, ScrobbleArgs, ServerType } from '/@/shared/types/domain-types';
import { PlayerStatus } from '/@/shared/types/types';

const mock = vi.hoisted(() => ({
    changed: vi.fn(),
    current: undefined as QueueSong | undefined,
    debug: vi.fn(),
    libraryEnabled: true,
    mutate: vi.fn<(args: ScrobbleArgs, options: { onSuccess: () => void }) => void>(),
    notify: false,
    onlineSong: false,
    privateMode: false,
    progress: vi.fn(),
    status: 'playing',
    streamingEnabled: true,
    streamingScrobble: vi.fn(),
    timestamp: 0,
    transition: vi.fn(),
}));
vi.mock('/@/renderer/components/item-image/item-image', () => ({
    useItemImageUrl: () => undefined,
}));
vi.mock('/@/renderer/features/search/utils/streaming-track-to-song', () => ({
    isOnlineSong: () => mock.onlineSong,
    parseBiliSongId: () => null,
}));
vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        hostBridge: {
            streaming: {
                scrobble: mock.streamingScrobble,
            },
        },
    }),
}));
vi.mock('/@/renderer/features/player/mutations/scrobble-mutation', () => ({
    useSendScrobble: () => ({ mutate: mock.mutate }),
}));
vi.mock('/@/shared/api/utils', () => ({ hasFeature: () => true }));
vi.mock('/@/renderer/utils/logger', () => ({
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock('/@/renderer/store', () => {
    const subscribe = (fn: typeof mock.progress) => (callback: typeof fn) => {
        fn.mockImplementation(callback);
        return () => fn.mockReset();
    };
    return {
        getServerById: () => ({}),
        publishScrobbleDebug: mock.debug,
        ScrobbleMinimumMode: { BOTH: 'both', PERCENTAGE: 'percentage', SECONDS: 'seconds' },
        subscribeCurrentTrack: subscribe(mock.changed),
        subscribePlayerProgress: subscribe(mock.progress),
        subscribePlayerStatus: subscribe(mock.transition),
        useAppStore: () => mock.privateMode,
        usePlayerSong: () => mock.current,
        usePlayerSpeed: () => 1.25,
        usePlayerStore: {
            getState: () => ({
                getCurrentSong: () => mock.current,
                player: { status: mock.status },
            }),
        },
        useSettingsStore: (selector: (s: unknown) => unknown) =>
            selector({
                playback: {
                    scrobble: {
                        enabled: mock.libraryEnabled,
                        minimumMode: 'seconds',
                        notify: mock.notify,
                        scrobbleAtDuration: 6,
                        streamingEnabled: mock.streamingEnabled,
                    },
                },
            }),
        useTimestampStoreBase: { getState: () => ({ timestamp: mock.timestamp }) },
    };
});
function change(id: string, server = ServerType.JELLYFIN) {
    const previous = mock.current;
    mock.current = song(id, server);
    mock.changed({ index: 1, song: mock.current }, { index: 0, song: previous });
}
function progress(timestamp: number) {
    const previous = mock.timestamp;
    mock.timestamp = timestamp;
    mock.progress({ timestamp }, { timestamp: previous });
}
function song(id: string, server = ServerType.JELLYFIN) {
    return {
        _itemType: 'song',
        _serverId: 'server',
        _serverType: server,
        _uniqueId: id,
        albumId: 'album',
        duration: 50000,
        id,
        isResumable: true,
    } as QueueSong;
}
function transition(status: PlayerStatus) {
    const previous = mock.status;
    mock.status = status;
    mock.transition({ status }, { status: previous });
}
const queries = () => mock.mutate.mock.calls.map(([args]) => args.query);

describe('scrobble reporting', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        mock.status = PlayerStatus.PLAYING;
        mock.libraryEnabled = true;
        mock.streamingEnabled = true;
        mock.onlineSong = false;
        mock.notify = false;
        mock.privateMode = false;
        mock.current = song('a');
        mock.timestamp = 0;
        mock.streamingScrobble.mockResolvedValue([]);
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
        vi.clearAllMocks();
    });
    it('allows desktop notifications in private mode without sending playback reports', () => {
        const notification = vi.fn();
        vi.stubGlobal('Notification', notification);
        mock.privateMode = true;
        const { rerender, unmount } = render(createElement(ScrobbleHook));
        expect(mock.changed.getMockImplementation()).toBeUndefined();

        mock.notify = true;
        rerender(createElement(ScrobbleHook));
        change('private');
        progress(3);
        progress(6);
        invokeScrobbleForceSubmit();
        vi.advanceTimersByTime(2500);
        unmount();
        expect(notification).toHaveBeenCalledTimes(1);
        expect(mock.mutate).not.toHaveBeenCalled();
        expect(mock.streamingScrobble).not.toHaveBeenCalled();
    });

    it('counts listened time across a jump and resumes Jellyfin only after successful submission', () => {
        const { unmount } = renderHook(useScrobble);
        progress(3);
        progress(20);
        progress(23);
        expect(queries().map((q) => q.event)).toEqual(['timeupdate', undefined]);
        expect(queries()[1]).toMatchObject({
            id: 'a',
            mediaType: 'song',
            playbackRate: 1.25,
            submission: true,
        });
        mock.mutate.mock.calls[1][1].onSuccess();
        expect(queries()[2]).toMatchObject({
            event: 'unpause',
            position: 230000000,
            submission: false,
        });
        invokeScrobbleForceSubmit();
        mock.current = song('b');
        mock.mutate.mock.calls[3][1].onSuccess();
        expect(queries()).toHaveLength(4);
        unmount();
    });
    it('debounces changes and reports stop before start using the previous server clock', () => {
        const { unmount } = renderHook(useScrobble);
        change('b', ServerType.NAVIDROME);
        progress(4);
        progress(8);
        progress(0);
        mock.mutate.mockClear();
        change('c');
        vi.advanceTimersByTime(1999);
        expect(queries()).toHaveLength(0);
        vi.advanceTimersByTime(1);
        expect(queries().map(({ event, id, position }) => [id, event, position])).toEqual([
            ['b', 'stop', 8000],
            ['c', 'start', 0],
        ]);
        unmount();
    });
    it('throttles seek, reports stop once, and unsubscribes on unmount', () => {
        const { unmount } = renderHook(useScrobble);
        transition(PlayerStatus.PAUSED);
        eventEmitter.emit('PLAYER_SEEK_TO_TIMESTAMP', { timestamp: 2 });
        eventEmitter.emit('PLAYER_SEEK_TO_TIMESTAMP', { timestamp: 4 });
        transition(PlayerStatus.PLAYING);
        transition(PlayerStatus.STOPPED);
        transition(PlayerStatus.PLAYING);
        eventEmitter.emit('PLAYER_REPEATED', { index: 1 });
        unmount();
        eventEmitter.emit('PLAYER_REPEATED', { index: 1 });
        progress(3);
        invokeScrobbleForceSubmit();
        expect(queries().map((q) => q.event)).toEqual([
            'pause',
            'pause',
            'unpause',
            'stop',
            'start',
            'start',
        ]);
    });
    it('publishes per-platform streaming scrobble results to debug store', async () => {
        mock.streamingScrobble.mockResolvedValue([
            { matchedId: '123', ok: true, platform: 'wy' },
            { error: 'QQ scrobble error -1', matchedId: 'abc', ok: false, platform: 'tx' },
        ]);
        const { unmount } = renderHook(useScrobble);
        invokeScrobbleForceSubmit();
        await vi.waitFor(() => {
            expect(mock.debug).toHaveBeenCalledWith(
                expect.objectContaining({
                    streamingError: undefined,
                    streamingResults: [
                        { matchedId: '123', ok: true, platform: 'wy' },
                        {
                            error: 'QQ scrobble error -1',
                            matchedId: 'abc',
                            ok: false,
                            platform: 'tx',
                        },
                    ],
                    streamingSyncing: false,
                }),
            );
        });
        unmount();
    });

    it('routes local tracks to local stats and streaming scrobble independently of remote library toggle', () => {
        mock.libraryEnabled = false;
        mock.streamingEnabled = true;
        mock.current = song('local-1', ServerType.LOCAL);
        const { unmount } = renderHook(useScrobble);
        change('local-2', ServerType.LOCAL);
        vi.advanceTimersByTime(2500);
        // Local tracks should never emit remote start/stop playback reports
        expect(queries()).toHaveLength(0);

        progress(3);
        progress(6);
        expect(queries()).toEqual([expect.objectContaining({ id: 'local-2', submission: true })]);
        expect(mock.streamingScrobble).toHaveBeenCalledTimes(1);
        unmount();
    });

    it('routes online streaming tracks exclusively to streaming scrobble', () => {
        mock.libraryEnabled = true;
        mock.streamingEnabled = true;
        mock.onlineSong = true;
        mock.current = {
            ...song('wy:123', ServerType.NAVIDROME),
            _onlineSource: { id: '123', platform: 'wy' },
        } as QueueSong;
        const { unmount } = renderHook(useScrobble);
        progress(3);
        progress(6);
        expect(queries()).toHaveLength(0);
        expect(mock.streamingScrobble).toHaveBeenCalledWith(
            expect.objectContaining({
                sourceId: '123',
                sourcePlatform: 'wy',
            }),
        );
        unmount();
    });

    it('allows enabling remote library scrobble while disabling streaming platform scrobble', () => {
        mock.libraryEnabled = true;
        mock.streamingEnabled = false;
        mock.current = song('remote-1', ServerType.NAVIDROME);
        const { unmount } = renderHook(useScrobble);
        progress(3);
        progress(6);
        expect(queries()).toEqual([expect.objectContaining({ id: 'remote-1', submission: true })]);
        expect(mock.streamingScrobble).not.toHaveBeenCalled();
        unmount();
    });
});
