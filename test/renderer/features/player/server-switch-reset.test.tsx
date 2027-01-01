// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    clearQueue: vi.fn(),
    currentServerId: 'server-a',
    currentSong: undefined as undefined | { _serverId?: string },
    mediaStop: vi.fn(),
}));

vi.mock('/@/renderer/store/auth.store', () => ({
    useCurrentServerId: () => mocks.currentServerId,
}));

vi.mock('/@/renderer/store/player.store', () => ({
    usePlayerStore: {
        getState: () => ({
            clearQueue: mocks.clearQueue,
            getCurrentSong: () => mocks.currentSong,
            mediaStop: mocks.mediaStop,
        }),
    },
}));

vi.mock('/@/renderer/utils/logger', () => ({
    logger: { debug: vi.fn() },
}));

import {
    resetPlaybackForServerSwitch,
    shouldResetHydratedQueueForServer,
    useServerSwitchPlaybackReset,
} from '/@/renderer/features/player/utils/server-switch-reset';

function TestHarness() {
    useServerSwitchPlaybackReset();
    return null;
}

describe('server-switch-reset', () => {
    beforeEach(() => {
        mocks.clearQueue.mockReset();
        mocks.mediaStop.mockReset();
        mocks.currentServerId = 'server-a';
        mocks.currentSong = undefined;
    });

    it('stops playback with reset and clears queue', () => {
        resetPlaybackForServerSwitch();
        expect(mocks.mediaStop).toHaveBeenCalledWith({ reset: true });
        expect(mocks.clearQueue).toHaveBeenCalledTimes(1);
    });

    it('detects mismatched hydrated queue while keeping same-server and online tracks', () => {
        mocks.currentSong = { _serverId: 'server-b' };
        expect(shouldResetHydratedQueueForServer('server-a')).toBe(true);

        mocks.currentSong = { _serverId: 'server-a' };
        expect(shouldResetHydratedQueueForServer('server-a')).toBe(false);

        mocks.currentSong = { _serverId: '__online__' };
        expect(shouldResetHydratedQueueForServer('server-a')).toBe(false);

        mocks.currentSong = undefined;
        expect(shouldResetHydratedQueueForServer('server-a')).toBe(false);
    });

    it('resets playback when switching from server A to server B', () => {
        mocks.currentSong = { _serverId: 'server-a' };
        const { rerender } = render(<TestHarness />);
        expect(mocks.mediaStop).not.toHaveBeenCalled();

        mocks.currentServerId = 'server-b';
        rerender(<TestHarness />);
        expect(mocks.mediaStop).toHaveBeenCalledWith({ reset: true });
        expect(mocks.clearQueue).toHaveBeenCalledTimes(1);
    });

    it('resets playback when logging out to no server', () => {
        mocks.currentSong = { _serverId: 'server-a' };
        const { rerender } = render(<TestHarness />);
        expect(mocks.mediaStop).not.toHaveBeenCalled();

        mocks.currentServerId = '';
        rerender(<TestHarness />);
        expect(mocks.mediaStop).toHaveBeenCalledWith({ reset: true });
        expect(mocks.clearQueue).toHaveBeenCalledTimes(1);
    });

    it('does not reset playback when server ID stays unchanged', () => {
        mocks.currentSong = { _serverId: 'server-a' };
        const { rerender } = render(<TestHarness />);
        rerender(<TestHarness />);
        expect(mocks.mediaStop).not.toHaveBeenCalled();
        expect(mocks.clearQueue).not.toHaveBeenCalled();
    });

    it('clears mismatched persisted queue on initial mount', () => {
        mocks.currentSong = { _serverId: 'server-other' };
        render(<TestHarness />);
        expect(mocks.mediaStop).toHaveBeenCalledWith({ reset: true });
        expect(mocks.clearQueue).toHaveBeenCalledTimes(1);
    });
});
