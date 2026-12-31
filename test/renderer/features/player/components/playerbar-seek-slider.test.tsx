// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PlayerbarSeekSlider } from '/@/renderer/features/player/components/playerbar-seek-slider';
import { PlayerStatus } from '/@/shared/types/types';

const state = vi.hoisted(() => ({
    getCurrentSong: () => undefined,
    nativeMs: undefined as number | undefined,
    onProgress: vi.fn<() => void>(),
    onResync: vi.fn<() => void>(),
    onSpeed: vi.fn<() => void>(),
    onStatus: vi.fn<() => void>(),
    player: { speed: 1, status: '' as PlayerStatus },
    timestamp: 0,
}));

vi.mock('/@/renderer/features/player/components/playerbar-slider', () => ({
    CustomPlayerbarSlider: ({
        onChange,
        onChangeEnd,
        ref,
    }: {
        onChange: (seconds: number) => void;
        onChangeEnd: (seconds: number) => void;
        ref: React.Ref<HTMLDivElement>;
    }) => (
        <div ref={ref}>
            <div
                className="mantine-Slider-bar"
                onPointerDown={() => onChange(80)}
                onPointerUp={() => onChangeEnd(80)}
            />
        </div>
    ),
}));

vi.mock('/@/renderer/features/player/context/player-context', () => ({
    usePlayer: () => ({ mediaSeekToTimestamp: vi.fn() }),
}));

vi.mock('/@/renderer/features/player/audio-player/native-playback-clock', () => ({
    nativePlaybackTimeMs: () => state.nativeMs,
    subscribeNativePlaybackResync: (callback: () => void) => {
        state.onResync.mockImplementation(callback);
        return () => state.onResync.mockReset();
    },
}));

vi.mock('/@/renderer/store', () => ({
    subscribePlayerSpeed: (callback: () => void) => {
        state.onSpeed.mockImplementation(callback);
        return () => state.onSpeed.mockReset();
    },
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
    state.nativeMs = undefined;
    state.player.speed = 1;
    vi.useRealTimers();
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

    it('retimes one ticker, uses native time until unavailable and stops on unmount', () => {
        vi.useFakeTimers();
        vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
        state.player.status = PlayerStatus.PLAYING;
        state.nativeMs = 60_000;
        const { container, unmount } = render(<PlayerbarSeekSlider max={120} min={0} />);
        const ratio = () =>
            container
                .querySelector<HTMLElement>('.mantine-Slider-bar')!
                .style.getPropertyValue('--seek-ratio');
        expect(ratio()).toBe('0.5');
        state.nativeMs = 30_000;
        state.onProgress();
        vi.advanceTimersByTime(299);
        expect(ratio()).toBe('0.5');
        vi.advanceTimersByTime(1);
        expect(ratio()).toBe('0.25');
        state.player.speed = 4;
        state.onSpeed();
        expect(vi.getTimerCount()).toBe(1);
        state.nativeMs = 90_000;
        vi.advanceTimersByTime(100);
        expect(ratio()).toBe('0.75');
        state.nativeMs = undefined;
        state.timestamp = 12;
        state.onResync();
        expect(ratio()).toBe('0.1');
        unmount();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('holds the dragged position until seek times out, then resumes the live clock', () => {
        vi.useFakeTimers();
        vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
        state.player.status = PlayerStatus.PLAYING;
        state.timestamp = 20;
        const { container } = render(<PlayerbarSeekSlider max={100} min={0} />);
        const bar = container.querySelector<HTMLElement>('.mantine-Slider-bar')!;
        fireEvent.pointerDown(bar);
        expect(bar.style.getPropertyValue('--seek-ratio')).toBe('0.8');
        expect(vi.getTimerCount()).toBe(0);
        fireEvent.pointerUp(bar);
        state.timestamp = 25;
        act(() => {
            vi.advanceTimersByTime(999);
        });
        expect(bar.style.getPropertyValue('--seek-ratio')).toBe('0.8');
        act(() => {
            vi.advanceTimersByTime(1);
        });
        expect(bar.style.getPropertyValue('--seek-ratio')).toBe('0.25');
        expect(vi.getTimerCount()).toBe(1);
    });
});
