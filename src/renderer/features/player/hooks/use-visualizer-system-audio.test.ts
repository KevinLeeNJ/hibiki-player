// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useVisualizerSystemAudio } from './use-visualizer-system-audio';

const mocks = vi.hoisted(() => ({ setWebAudio: vi.fn() }));
vi.mock('is-electron', () => ({ default: () => true }));
vi.mock('/@/i18n/i18n', () => ({ default: { t: vi.fn() } }));
vi.mock('/@/renderer/features/player/hooks/use-webaudio', () => ({
    useWebAudio: () => ({
        setWebAudio: mocks.setWebAudio,
        webAudio: mocks.setWebAudio.mock.lastCall?.[0],
    }),
}));
vi.mock('/@/renderer/utils/logger', () => ({ logger: { debug: vi.fn(), warn: vi.fn() } }));
vi.mock('/@/shared/components/toast/toast', () => ({ toast: { error: vi.fn() } }));

afterEach(() => {
    cleanup();
    delete (window as { api?: unknown }).api;
    vi.unstubAllGlobals();
});

it('captures to a silent context and releases its tracks and context when hidden', async () => {
    const createContext = vi.fn();
    const close = vi.fn(async () => {});
    class SilentContext {
        close = close;
        createMediaStreamSource = vi.fn();
        resume = vi.fn(async () => {});
        get sinkId() {
            return { type: 'none' };
        }
        constructor(options: AudioContextOptions) {
            createContext(options);
        }
    }
    vi.stubGlobal('AudioContext', SilentContext);
    const setLocalSurfaceVisible = vi.fn();
    (window as { api?: unknown }).api = { visualizer: { setLocalSurfaceVisible } };
    const track = { stop: vi.fn() };
    const capture = { getAudioTracks: () => [track], getTracks: () => [track] };
    const getDisplayMedia = vi.fn(async () => capture);
    vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia } });

    const success = vi.fn();
    const view = renderHook(
        (visible: boolean) =>
            useVisualizerSystemAudio({
                onSystemAudioCaptureSuccess: success,
                shouldAttemptConnection: visible,
            }),
        { initialProps: true },
    );
    await waitFor(() => expect(success).toHaveBeenCalledOnce());
    expect(setLocalSurfaceVisible).toHaveBeenCalledWith(true);
    expect(createContext).toHaveBeenCalledWith({
        latencyHint: 'playback',
        sinkId: { type: 'none' },
    });

    view.rerender(false);
    expect(track.stop).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(mocks.setWebAudio).toHaveBeenLastCalledWith(undefined);
});
