// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { VisualizerSystemAudioBridgeHook } from '/@/renderer/features/visualizer/components/visualizer-system-audio-bridge';
import { setNativeVisualizerFailed } from '/@/renderer/features/visualizer/native-visualizer-status';
import { PlayerType } from '/@/shared/types/types';

const mocks = vi.hoisted(() => ({
    nativeBridgeRender: vi.fn(),
    settings: { audioExclusiveMode: 'no' },
    useVisualizerSystemAudio: vi.fn(),
}));

vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        isDesktop: () => true,
    };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('/@/renderer/features/player/hooks/use-is-local-visualizer-surface-visible', () => ({
    useIsLocalVisualizerSurfaceVisible: () => true,
}));
vi.mock('/@/renderer/features/player/hooks/use-visualizer-system-audio', () => ({
    useVisualizerSystemAudio: mocks.useVisualizerSystemAudio,
}));
vi.mock('/@/renderer/features/visualizer/components/native-visualizer-bridge', () => ({
    NativeVisualizerBridge: () => {
        mocks.nativeBridgeRender();
        return null;
    },
}));
vi.mock('/@/renderer/store', () => ({
    useFullScreenPlayerStore: { getState: () => ({ visualizerExpanded: false }) },
    useMpvSettings: () => mocks.settings,
    usePlaybackType: () => PlayerType.LOCAL,
}));
vi.mock('/@/shared/components/modal/modal', () => ({
    Modal: ({ opened }: { opened: boolean }) =>
        opened ? <div data-testid="consent-modal" /> : null,
}));
vi.mock('/@/shared/components/button/button', () => ({ Button: () => null }));
vi.mock('/@/shared/components/group/group', () => ({ Group: () => null }));
vi.mock('/@/shared/components/stack/stack', () => ({ Stack: () => null }));
vi.mock('/@/shared/components/text/text', () => ({ Text: () => null }));

afterEach(() => {
    cleanup();
    setNativeVisualizerFailed(false);
    mocks.settings.audioExclusiveMode = 'no';
    mocks.nativeBridgeRender.mockReset();
    mocks.useVisualizerSystemAudio.mockReset();
    delete (window as { api?: unknown }).api;
    vi.unstubAllGlobals();
});

it('uses NativeVisualizerBridge on macOS shared mode without system audio consent or loopback', async () => {
    class SilentContext {
        get sinkId() {
            return { type: 'none' };
        }
    }
    vi.stubGlobal('AudioContext', SilentContext);
    const setLocalSurfaceVisible = vi.fn();
    (window as { api?: unknown }).api = {
        localSettings: { get: vi.fn(async () => false), set: vi.fn() },
        utils: { isMacOS: () => true, isWindows: () => false },
        visualizer: { setLocalSurfaceVisible },
    };

    const view = render(<VisualizerSystemAudioBridgeHook />);

    await waitFor(() => expect(mocks.nativeBridgeRender).toHaveBeenCalled());
    expect(view.queryByTestId('consent-modal')).toBeNull();
    expect(setLocalSurfaceVisible).toHaveBeenCalledWith(false);
    expect(mocks.useVisualizerSystemAudio).toHaveBeenLastCalledWith(
        expect.objectContaining({ shouldAttemptConnection: false }),
    );
});

it('uses system audio loopback on Windows shared mode', async () => {
    const setLocalSurfaceVisible = vi.fn();
    (window as { api?: unknown }).api = {
        localSettings: { get: vi.fn(async () => true), set: vi.fn() },
        utils: { isMacOS: () => false, isWindows: () => true },
        visualizer: { setLocalSurfaceVisible },
    };

    render(<VisualizerSystemAudioBridgeHook />);

    await waitFor(() =>
        expect(mocks.useVisualizerSystemAudio).toHaveBeenLastCalledWith(
            expect.objectContaining({ shouldAttemptConnection: true }),
        ),
    );
    expect(mocks.nativeBridgeRender).not.toHaveBeenCalled();
    expect(setLocalSurfaceVisible).toHaveBeenCalledWith(true);
});
