// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { eventEmitter } from '/@/renderer/events/event-emitter';
import { MediaSessionHook } from '/@/renderer/features/player/hooks/use-media-session';
import { usePlayerStore } from '/@/renderer/store/player.store';
import { Song } from '/@/shared/types/domain-types';
import { Play, PlayerType } from '/@/shared/types/types';

const fixture = vi.hoisted(() => {
    const handlers = new Map<MediaSessionAction, MediaSessionActionHandler>();
    const session = {
        metadata: null as MediaMetadata | null,
        playbackState: 'none',
        setActionHandler: vi.fn(
            (name: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
                if (handler) handlers.set(name, handler);
                else handlers.delete(name);
            },
        ),
    };
    Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: session });
    return {
        enabled: true,
        handlers,
        mac: false,
        player: { mediaSeekToTimestamp: vi.fn() },
        session,
        skip: 7,
    };
});
vi.mock('idb-keyval', () => ({
    delMany: vi.fn(),
    getMany: vi.fn(async () => []),
    setMany: vi.fn(),
}));
vi.mock('/@/renderer/platform/runtime', async (original) => ({
    ...(await original<typeof import('/@/renderer/platform/runtime')>()),
    getDesktopBridge: () => ({ utils: { isMacOS: () => fixture.mac, isWindows: () => false } }),
}));
vi.mock('/@/renderer/components/item-image/item-image', () => ({ getItemImageUrl: () => 'cover' }));
vi.mock('/@/renderer/features/player/context/player-context', () => ({
    usePlayer: () => fixture.player,
}));
vi.mock('/@/renderer/store', async () => ({
    ...(await import('/@/renderer/store/player.store')),
    useMediaSessionEnabled: () => fixture.enabled,
    usePlaybackType: () => PlayerType.LOCAL,
    useSkipButtons: () => ({ skipForwardSeconds: fixture.skip }),
    useTimestampStoreBase: { getState: () => ({ timestamp: 20 }) },
}));

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
        'MediaMetadata',
        class {
            constructor(metadata: MediaMetadataInit) {
                Object.assign(this, metadata);
            }
        },
    );
    fixture.enabled = true;
    fixture.skip = 7;
    fixture.mac = false;
    fixture.session.metadata = null;
    usePlayerStore.getState().clearQueue();
});
afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    vi.useRealTimers();
});

function play(id: string) {
    usePlayerStore.getState().addToQueueByType([{ id, name: id } as Song], Play.NOW);
}

it('keeps handlers stable while using the latest skip preference and player', () => {
    const { rerender, unmount } = render(createElement(MediaSessionHook));
    expect(fixture.handlers.size).toBe(8);
    const handler = fixture.handlers.get('seekforward')!;
    handler({ action: 'seekforward' });
    expect(fixture.player.mediaSeekToTimestamp).toHaveBeenCalledWith(27);
    fixture.player = { mediaSeekToTimestamp: vi.fn() };
    fixture.skip = 11;
    rerender(createElement(MediaSessionHook));
    expect(fixture.session.setActionHandler).toHaveBeenCalledTimes(8);
    handler({ action: 'seekforward' });
    expect(fixture.player.mediaSeekToTimestamp).toHaveBeenCalledWith(31);
    fixture.enabled = false;
    rerender(createElement(MediaSessionHook));
    expect(fixture.handlers.size).toBe(0);
    fixture.enabled = true;
    rerender(createElement(MediaSessionHook));
    expect(fixture.handlers.size).toBe(8);
    unmount();
    expect(fixture.handlers.size).toBe(0);
});

it('publishes only the last skip, republishes on repeat and cancels pending work on unmount', () => {
    const { unmount } = render(createElement(MediaSessionHook));
    play('first');
    play('second');
    act(() => {
        vi.advanceTimersByTime(99);
    });
    expect(fixture.session.metadata).toBeNull();
    act(() => {
        vi.advanceTimersByTime(1);
    });
    expect(fixture.session.metadata?.title).toBe('second');
    usePlayerStore.getState().mediaPause();
    expect(fixture.session.playbackState).toBe('paused');
    fixture.session.metadata = null;
    eventEmitter.emit('PLAYER_REPEATED', { index: 0 });
    act(() => {
        vi.advanceTimersByTime(100);
    });
    expect(fixture.session.metadata).toMatchObject({ title: 'second' });
    play('third');
    unmount();
    act(() => {
        vi.advanceTimersByTime(100);
    });
    expect(fixture.session.metadata).toMatchObject({ title: 'second' });
});

it('discards a pending update across a rapid disable and re-enable', () => {
    const { rerender } = render(createElement(MediaSessionHook));
    play('first');
    fixture.enabled = false;
    rerender(createElement(MediaSessionHook));
    fixture.enabled = true;
    rerender(createElement(MediaSessionHook));
    act(() => {
        vi.advanceTimersByTime(100);
    });
    expect(fixture.session.metadata).toBeNull();
});

it('leaves native media controls in charge on macOS', () => {
    fixture.mac = true;
    render(createElement(MediaSessionHook));
    play('first');
    act(() => {
        vi.advanceTimersByTime(100);
    });
    expect(fixture.handlers.size).toBe(0);
    expect(fixture.session.metadata).toBeNull();
});

it('honors an absolute seek to zero before considering a relative offset', () => {
    render(createElement(MediaSessionHook));
    const seek = fixture.handlers.get('seekto')!;
    seek({ action: 'seekto', seekOffset: 3, seekTime: 0 });
    expect(fixture.player.mediaSeekToTimestamp).toHaveBeenLastCalledWith(0);
    seek({ action: 'seekto', seekOffset: 3 });
    expect(fixture.player.mediaSeekToTimestamp).toHaveBeenLastCalledWith(23);
});

it('keeps playback usable when the browser lacks the Media Session API', () => {
    vi.stubGlobal('navigator', {});
    render(createElement(MediaSessionHook));
    play('first');
    act(() => {
        vi.advanceTimersByTime(100);
    });
    expect(fixture.handlers.size).toBe(0);
});

it('keeps actions working without MediaMetadata', () => {
    vi.stubGlobal('MediaMetadata', undefined);
    render(createElement(MediaSessionHook));
    play('first');
    act(() => {
        vi.advanceTimersByTime(100);
    });
    expect(fixture.handlers.size).toBe(8);
    expect(fixture.session.metadata).toBeNull();
});
