// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import {
    clearNativePlaybackClock,
    updateNativePlaybackClock,
} from '/@/renderer/features/player/audio-player/native-playback-clock';
import { TransitionTypeConfig } from '/@/renderer/features/player/components/transition-config';
import {
    useVisualizerBlockReason,
    useVisualizerExclusiveMode,
} from '/@/renderer/features/player/hooks/use-visualizer-exclusive-blocked';
import { PlayerStyle, PlayerType } from '/@/shared/types/types';

const fixture = vi.hoisted(() => ({
    playback: {
        mpvProperties: { audioExclusiveMode: 'yes', audioSampleRateHz: 0 },
        nativeAudioDeviceId: 'default',
        type: 'local',
    },
    setTransitionType: vi.fn(),
}));
vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        isDesktop: () => true,
    };
});
vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, options?: { context?: string }) => options?.context ?? key,
    }),
}));
vi.mock('/@/renderer/features/player/hooks/use-transition-control-disabled', () => ({
    useTransitionControlDisabled: () => false,
}));
vi.mock('/@/renderer/store', () => ({
    usePlaybackType: () => fixture.playback.type,
    usePlayerActions: () => ({ setTransitionType: fixture.setTransitionType }),
    usePlayerProperties: () => ({ transitionType: PlayerStyle.GAPLESS }),
    useSettingsStore: (selector: (state: typeof fixture) => unknown) => selector(fixture),
    useSettingsStoreActions: () => ({ setSettings: vi.fn() }),
}));
vi.mock('/@/shared/components/button/button', () => ({
    Button: ({ children, onClick }: React.PropsWithChildren<{ onClick?: () => void }>) => (
        <button onClick={onClick} type="button">
            {children}
        </button>
    ),
}));
vi.mock('/@/shared/components/group/group', () => ({
    Group: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
}));
vi.mock('/@/shared/components/select/select', () => ({
    Select: ({
        data,
        onChange,
    }: {
        data: { disabled?: boolean; label: string; value: string }[];
        onChange: (value: string) => void;
    }) => (
        <>
            {data.map(({ disabled, label, value }) => (
                <button disabled={disabled} key={value} onClick={() => onChange(value)}>
                    {label}
                </button>
            ))}
        </>
    ),
}));
vi.mock('/@/shared/components/stack/stack', () => ({
    Stack: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
}));
vi.mock('/@/shared/components/text/text', () => ({
    Text: ({ children }: React.PropsWithChildren) => <p>{children}</p>,
}));

afterEach(() => {
    cleanup();
    fixture.playback.type = PlayerType.LOCAL;
    fixture.playback.mpvProperties.audioSampleRateHz = 0;
    clearNativePlaybackClock();
    vi.unstubAllGlobals();
});

it('greys out only the transitions when the native engine detects a different next rate', () => {
    vi.stubGlobal('api', { utils: { isWindows: () => true } });
    render(<TransitionTypeConfig />);
    const gapless = screen.getByRole<HTMLButtonElement>('button', { name: 'optionNormal' });
    const crossfade = screen.getByRole<HTMLButtonElement>('button', { name: 'optionCrossFade' });
    const none = screen.getByRole<HTMLButtonElement>('button', { name: 'optionNone' });
    const smart = screen.getByRole<HTMLButtonElement>('button', { name: 'optionSmart' });
    expect(gapless.disabled).toBe(false);
    fireEvent.click(smart);
    expect(fixture.setTransitionType).toHaveBeenCalledWith(PlayerStyle.SMART);

    act(() =>
        updateNativePlaybackClock(
            {
                buffering: false,
                duration: 100,
                ended: false,
                error: null,
                instanceId: 'track',
                outputLatencyMs: 10,
                paused: false,
                position: 20,
                queueRevision: 1,
                sampleRate: 48000,
                transitionRateMismatch: true,
                underruns: 0,
            },
            1,
        ),
    );
    expect(gapless.disabled).toBe(true);
    expect(crossfade.disabled).toBe(true);
    expect(smart.disabled).toBe(true);
    expect(none.disabled).toBe(false);
    expect(screen.getByText('setting.playbackStyleRateMismatch')).toBeTruthy();

    act(clearNativePlaybackClock);
    expect(gapless.disabled).toBe(false);
    expect(crossfade.disabled).toBe(false);
});

it('suspends local exclusive output during DLNA and restores it without losing a fixed rate', () => {
    vi.stubGlobal('api', { utils: { isWindows: () => true } });
    const view = render(<TransitionTypeConfig />);
    const hooks = renderHook(() => [useVisualizerExclusiveMode(), useVisualizerBlockReason()]);
    expect(screen.getByText('setting.playbackStyleExclusiveAuto')).toBeTruthy();
    expect(hooks.result.current).toEqual([true, 'exclusive']);

    fixture.playback.mpvProperties.audioSampleRateHz = 96000;
    view.rerender(<TransitionTypeConfig />);
    expect(screen.queryByText('setting.playbackStyleExclusiveAuto')).toBeNull();

    fixture.playback.type = PlayerType.DLNA;
    view.rerender(<TransitionTypeConfig />);
    hooks.rerender();
    expect(screen.getByText('linkage.dlnaTransitionsUnavailable')).toBeTruthy();
    expect(hooks.result.current).toEqual([false, 'dlna']);

    fixture.playback.type = PlayerType.LOCAL;
    view.rerender(<TransitionTypeConfig />);
    hooks.rerender();
    expect(screen.queryByText('linkage.dlnaTransitionsUnavailable')).toBeNull();
    expect(screen.queryByText('setting.playbackStyleExclusiveAuto')).toBeNull();
    expect(hooks.result.current).toEqual([true, 'exclusive']);
});
