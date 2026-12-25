// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import {
    publishLiveWaveform,
    resetWaveformCacheForTests,
} from '/@/renderer/features/player/audio-player/waveform-cache';
import { NativePlayerbarWaveform } from '/@/renderer/features/player/components/native-playerbar-waveform';

const state = vi.hoisted(() => ({ seconds: 0, sync: () => {}, visible: true }));
vi.mock('/@/renderer/features/player/audio-player/native-playback-clock', () => ({
    nativePlaybackTimeMs: () => undefined,
    subscribeNativePlaybackResync: () => () => {},
}));
vi.mock('/@/renderer/platform/runtime', () => ({ getDesktopBridge: () => undefined }));
vi.mock('/@/renderer/utils/logger', () => ({ logger: { warn: vi.fn() } }));
vi.mock('/@/renderer/features/player/context/player-context', () => ({ usePlayer: () => ({}) }));
vi.mock('/@/renderer/hooks/use-document-visible', () => ({
    useDocumentVisible: () => state.visible,
}));
vi.mock('/@/renderer/themes/use-app-theme', () => ({ useAppThemeColors: () => ({ color: {} }) }));
vi.mock('/@/shared/components/text/text', () => ({ Text: () => null }));
vi.mock('/@/renderer/store', () => ({
    subscribePlayerSpeed: () => () => {},
    subscribePlayerStatus: () => () => {},
    usePlayerbarSlider: () => ({ barRadius: 4 }),
    usePlayerSong: () => ({ _serverId: 'test', duration: 240000, id: 'a' }),
    usePlayerStoreBase: { getState: () => ({ player: { status: 'paused' } }) },
}));
vi.mock('/@/renderer/store/timestamp.store', () => ({
    subscribePlayerProgress: (sync: () => void) => {
        state.sync = sync;
        return () => {};
    },
    useTimestampStoreBase: { getState: () => ({ timestamp: state.seconds }) },
}));

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    resetWaveformCacheForTests();
});

it('batches each layer into one fill and advances progress without repainting the bars', () => {
    const ctx = {
        beginPath: vi.fn(),
        clearRect: vi.fn(),
        fill: vi.fn(),
        roundRect: vi.fn(),
        setTransform: vi.fn(),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
        ctx as unknown as CanvasRenderingContext2D,
    );
    const { container, rerender } = render(<NativePlayerbarWaveform />);
    ctx.fill.mockClear();
    act(() => publishLiveWaveform('test:a:seconds:240', Array(256).fill(160), true));
    expect(ctx.fill).toHaveBeenCalledTimes(2);
    state.seconds = 120;
    act(() => state.sync());
    expect(container.querySelectorAll('canvas')[1].style.clipPath).toContain('50%');
    expect(ctx.fill).toHaveBeenCalledTimes(2);
    state.visible = false;
    rerender(<NativePlayerbarWaveform />);
    act(() => publishLiveWaveform('test:a:seconds:240', Array(256).fill(130), true));
    expect(ctx.fill).toHaveBeenCalledTimes(2);
    state.visible = true;
    rerender(<NativePlayerbarWaveform />);
    expect(ctx.fill).toHaveBeenCalledTimes(4);
});
