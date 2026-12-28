// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PlayerbarSeekSlider } from '/@/renderer/features/player/components/playerbar-seek-slider';
import { PlayerStatus } from '/@/shared/types/types';

const state = vi.hoisted(() => ({
    getCurrentSong: () => undefined,
    onProgress: vi.fn<() => void>(),
    onStatus: vi.fn<() => void>(),
    player: { speed: 1, status: '' as PlayerStatus },
    timestamp: 0,
}));

vi.mock('/@/renderer/features/player/components/playerbar-slider', () => ({
    CustomPlayerbarSlider: ({ ref }: { ref: React.Ref<HTMLDivElement> }) => (
        <div ref={ref}>
            <div className="mantine-Slider-bar" />
        </div>
    ),
}));

vi.mock('/@/renderer/features/player/context/player-context', () => ({
    usePlayer: () => ({ mediaSeekToTimestamp: vi.fn() }),
}));

vi.mock('/@/renderer/features/player/audio-player/native-playback-clock', () => ({
    nativePlaybackTimeMs: () => undefined,
    subscribeNativePlaybackResync: () => vi.fn(),
}));

vi.mock('/@/renderer/store', () => ({
    subscribePlayerSpeed: () => vi.fn(),
    subscribePlayerStatus: (callback: () => void) => {
        state.onStatus.mockImplementation(callback);
        return () => state.onStatus.mockReset();
    },
    usePlayerStoreBase: Object.assign(
        (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state),
        { getState: () => state },
    ),
}));

vi.mock('/@/renderer/store/timestamp.store', () => ({
    subscribePlayerProgress: (callback: () => void) => {
        state.onProgress.mockImplementation(callback);
        return () => state.onProgress.mockReset();
    },
    useTimestampStoreBase: { getState: () => state },
}));

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('PlayerbarSeekSlider', () => {
    it('composites only the moving fill and catches up after the document becomes visible', () => {
        const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
        state.player.status = PlayerStatus.PLAYING;
        state.timestamp = 20;
        const { container } = render(<PlayerbarSeekSlider max={100} min={0} />);
        const bar = container.querySelector<HTMLElement>('.mantine-Slider-bar')!;
        expect(bar.style.willChange).toBe('transform');
        expect(bar.style.getPropertyValue('--seek-ratio')).toBe('0.2');

        hidden.mockReturnValue(true);
        act(() => {
            document.dispatchEvent(new Event('visibilitychange'));
        });
        expect(bar.style.willChange).toBe('');
        state.timestamp = 50;
        state.onProgress();
        expect(bar.style.getPropertyValue('--seek-ratio')).toBe('0.2');

        hidden.mockReturnValue(false);
        act(() => {
            document.dispatchEvent(new Event('visibilitychange'));
        });
        expect(bar.style.getPropertyValue('--seek-ratio')).toBe('0.5');
        expect(bar.style.willChange).toBe('transform');

        state.player.status = PlayerStatus.PAUSED;
        state.onStatus();
        expect(bar.style.willChange).toBe('');
    });
});
