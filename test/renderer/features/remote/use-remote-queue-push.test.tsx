// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getItemImageUrlMock, queueListeners, stateHolder, trackListeners } = vi.hoisted(() => ({
    getItemImageUrlMock: vi.fn(() => 'http://server/cover.jpg'),
    queueListeners: new Set<() => void>(),
    stateHolder: {
        currentSong: {
            _serverId: 'srv-1',
            _uniqueId: 'uid-1',
            album: 'Album 1',
            artistName: 'Artist 1',
            duration: 180_000,
            id: 'song-1',
            imageUrl: null,
            name: 'Song 1',
        },
        items: [
            {
                _serverId: 'srv-1',
                _uniqueId: 'uid-1',
                album: 'Album 1',
                artistName: 'Artist 1',
                duration: 180_000,
                id: 'song-1',
                imageUrl: null,
                name: 'Song 1',
            },
        ],
    },
    trackListeners: new Set<(payload: { song: undefined | { _uniqueId: string } }) => void>(),
}));

vi.mock('/@/renderer/components/item-image/item-image', () => ({
    getItemImageUrl: getItemImageUrlMock,
}));

vi.mock('/@/renderer/store/settings.store', () => ({
    useRemoteSettings: () => ({ enabled: true }),
}));

vi.mock('/@/renderer/store/player.store', () => ({
    subscribeCurrentTrack: (cb: (payload: { song: undefined | { _uniqueId: string } }) => void) => {
        trackListeners.add(cb);
        return () => trackListeners.delete(cb);
    },
    subscribePlayerQueue: (cb: () => void) => {
        queueListeners.add(cb);
        return () => queueListeners.delete(cb);
    },
    usePlayerStoreBase: {
        getState: () => ({
            getCurrentSong: () => stateHolder.currentSong,
            getQueue: () => ({ items: stateHolder.items }),
        }),
    },
}));

import type { DesktopBridge } from '/@/shared/desktop-bridge';

import { RemoteQueuePushHook } from '/@/renderer/features/remote/hooks/use-remote-queue-push';
import { resetDesktopBridge, setDesktopBridge } from '/@/renderer/platform/runtime';

describe('RemoteQueuePushHook client presence gating', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        queueListeners.clear();
        trackListeners.clear();
        getItemImageUrlMock.mockClear();
        resetDesktopBridge();
    });

    afterEach(() => {
        vi.useRealTimers();
        resetDesktopBridge();
    });

    it('skips serializing and sending the queue while 0 remote clients are connected and flushes on first connect', async () => {
        let onClientsChangedCb: ((data: { count: number }) => void) | null = null;
        const updateQueue = vi.fn();

        setDesktopBridge({
            remote: {
                getClientCount: vi.fn(async () => 0),
                onClientsChanged: vi.fn((cb) => {
                    onClientsChangedCb = cb;
                    return () => {
                        onClientsChangedCb = null;
                    };
                }),
                updateQueue,
            },
        } as unknown as DesktopBridge);

        render(<RemoteQueuePushHook />);
        await act(async () => {
            await Promise.resolve();
            vi.advanceTimersByTime(500);
        });

        // Queue replacement while 0 remote clients are connected must do zero mapping and zero IPC
        for (const listener of queueListeners) {
            listener();
        }
        await act(async () => {
            vi.advanceTimersByTime(500);
        });

        expect(updateQueue).not.toHaveBeenCalled();
        expect(getItemImageUrlMock).not.toHaveBeenCalled();

        // When the first remote client connects, flush the full queue immediately
        act(() => {
            onClientsChangedCb?.({ count: 1 });
        });

        expect(updateQueue).toHaveBeenCalledTimes(1);
        expect(updateQueue).toHaveBeenCalledWith(
            'uid-1',
            expect.arrayContaining([expect.objectContaining({ id: 'song-1', uniqueId: 'uid-1' })]),
        );

        // Subsequent track change with an active client sends only currentUniqueId (no items)
        act(() => {
            for (const listener of trackListeners) {
                listener({ song: { _uniqueId: 'uid-2' } });
            }
            vi.advanceTimersByTime(300);
        });

        expect(updateQueue).toHaveBeenCalledTimes(2);
        expect(updateQueue).toHaveBeenLastCalledWith('uid-2');

        // After all clients disconnect, queue replacements are skipped again
        act(() => {
            onClientsChangedCb?.({ count: 0 });
            for (const listener of queueListeners) {
                listener();
            }
            vi.advanceTimersByTime(500);
        });

        expect(updateQueue).toHaveBeenCalledTimes(2);
    });
});
