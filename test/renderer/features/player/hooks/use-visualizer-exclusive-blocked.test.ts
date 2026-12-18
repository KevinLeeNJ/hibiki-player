// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import {
    useVisualizerExclusiveBlocked,
    useVisualizerNativeCapture,
} from '/@/renderer/features/player/hooks/use-visualizer-exclusive-blocked';
import { setNativeVisualizerFailed } from '/@/renderer/features/visualizer/native-visualizer-status';
import { PlayerType } from '/@/shared/types/types';

const settings = vi.hoisted(() => ({
    mpvProperties: { audioExclusiveMode: 'yes' },
    nativeAudioDeviceId: 'BuiltInSpeakerDevice',
}));
vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        isDesktop: () => true,
    };
});
vi.mock('/@/renderer/store', () => ({
    usePlaybackSettings: () => settings,
    usePlaybackType: () => PlayerType.LOCAL,
}));

afterEach(() => {
    cleanup();
    setNativeVisualizerFailed(false);
    settings.mpvProperties.audioExclusiveMode = 'yes';
    settings.nativeAudioDeviceId = 'BuiltInSpeakerDevice';
    vi.unstubAllGlobals();
});

it('disables the exclusive visualizer only when its silent input is unavailable', () => {
    vi.stubGlobal('api', { utils: { isWindows: () => true } });
    vi.stubGlobal('AudioContext', undefined);
    const { rerender, result } = renderHook(useVisualizerExclusiveBlocked);
    expect(result.current).toBe(true);

    class SilentContext {
        get sinkId() {
            return { type: 'none' };
        }
    }
    vi.stubGlobal('AudioContext', SilentContext);
    rerender();
    expect(result.current).toBe(false);

    act(() => setNativeVisualizerFailed(true));
    expect(result.current).toBe(true);

    // On Tauri, shared mode also uses native visualizer capture, so failure keeps it blocked.
    settings.mpvProperties.audioExclusiveMode = 'no';
    rerender();
    expect(result.current).toBe(true);

    act(() => setNativeVisualizerFailed(false));
    settings.mpvProperties.audioExclusiveMode = 'yes';
    vi.stubGlobal('api', { utils: { isMacOS: () => true, isWindows: () => false } });
    rerender();
    expect(result.current).toBe(false);

    vi.stubGlobal('api', { utils: { isMacOS: () => false, isWindows: () => false } });
    rerender();
    expect(result.current).toBe(false);
});

it('uses native visualizer capture on macOS in both shared and exclusive modes', () => {
    class SilentContext {
        get sinkId() {
            return { type: 'none' };
        }
    }
    vi.stubGlobal('AudioContext', SilentContext);
    vi.stubGlobal('api', { utils: { isMacOS: () => true, isWindows: () => false } });

    settings.mpvProperties.audioExclusiveMode = 'no';
    const nativeHook = renderHook(useVisualizerNativeCapture);
    const blockedHook = renderHook(useVisualizerExclusiveBlocked);
    expect(nativeHook.result.current).toBe(true);
    expect(blockedHook.result.current).toBe(false);

    act(() => setNativeVisualizerFailed(true));
    expect(blockedHook.result.current).toBe(true);

    act(() => setNativeVisualizerFailed(false));
    settings.mpvProperties.audioExclusiveMode = 'yes';
    nativeHook.rerender();
    blockedHook.rerender();
    expect(nativeHook.result.current).toBe(true);
    expect(blockedHook.result.current).toBe(false);

    // Tauri uses native visualizer capture on Windows in shared mode as well.
    settings.mpvProperties.audioExclusiveMode = 'no';
    vi.stubGlobal('api', { utils: { isMacOS: () => false, isWindows: () => true } });
    nativeHook.rerender();
    blockedHook.rerender();
    expect(nativeHook.result.current).toBe(true);
    expect(blockedHook.result.current).toBe(false);
});
