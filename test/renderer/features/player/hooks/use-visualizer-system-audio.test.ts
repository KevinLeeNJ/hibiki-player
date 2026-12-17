// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useVisualizerSystemAudio } from '/@/renderer/features/player/hooks/use-visualizer-system-audio';

const mocks = vi.hoisted(() => ({ setWebAudio: vi.fn() }));
vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        isDesktop: () => true,
    };
});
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

it('requests audio-only display media and stops any unexpected video tracks immediately', async () => {
    class SilentContext {
        close = vi.fn(async () => {});
        createMediaStreamSource = vi.fn();
        resume = vi.fn(async () => {});
        get sinkId() {
            return { type: 'none' };
        }
    }
    vi.stubGlobal('AudioContext', SilentContext);
    const setLocalSurfaceVisible = vi.fn();
    (window as { api?: unknown }).api = {
        utils: { isWindows: () => true },
        visualizer: { setLocalSurfaceVisible },
    };
    const audioTrack = { stop: vi.fn() };
    const videoTrack = { stop: vi.fn() };
    const capture = {
        getAudioTracks: () => [audioTrack],
        getTracks: () => [audioTrack, videoTrack],
        getVideoTracks: () => [videoTrack],
    };
    const getDisplayMedia = vi.fn(async () => capture);
    vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia } });

    const success = vi.fn();
    renderHook(() =>
        useVisualizerSystemAudio({
            onSystemAudioCaptureSuccess: success,
            shouldAttemptConnection: true,
        }),
    );

    await waitFor(() => expect(success).toHaveBeenCalledOnce());
    expect(getDisplayMedia).toHaveBeenCalledWith({
        audio: {
            autoGainControl: false,
            channelCount: 2,
            echoCancellation: false,
            noiseSuppression: false,
        },
        video: false,
    });
    expect(videoTrack.stop).toHaveBeenCalledOnce();
    expect(audioTrack.stop).not.toHaveBeenCalled();
});
