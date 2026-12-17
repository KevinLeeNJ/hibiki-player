import type { ReactNode } from 'react';

// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { Visualizer } from '/@/renderer/features/visualizer/components/audiomotionanalyzer/visualizer';

const fixture = vi.hoisted(() => ({
    canvasRemove: vi.fn(),
    connectInput: vi.fn(),
    context: {},
    create: vi.fn(),
    destroy: vi.fn(),
    exclusiveMode: false,
    node: {},
    setOptions: vi.fn(),
    settings: { audiomotionanalyzer: { maxFPS: 60 }, type: 'audiomotionanalyzer' },
}));
vi.mock('audiomotion-analyzer', () => ({
    default: class Analyzer {
        canvas = { remove: fixture.canvasRemove };
        connectInput = fixture.connectInput;
        destroy = fixture.destroy;
        setOptions = fixture.setOptions;
        constructor() {
            fixture.create();
        }
    },
}));
vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        isDesktop: () => true,
    };
});
vi.mock('/@/renderer/features/player/hooks/use-visualizer-exclusive-blocked', () => ({
    useVisualizerExclusiveMode: () => fixture.exclusiveMode,
}));
vi.mock('/@/renderer/features/player/hooks/use-webaudio', () => {
    const webAudio = { context: fixture.context, visualizerInputs: [fixture.node] };
    return { useWebAudio: () => ({ webAudio }) };
});
vi.mock('/@/renderer/features/player/utils/open-visualizer-settings-modal', () => ({
    openVisualizerSettingsModal: vi.fn(),
}));
vi.mock('/@/renderer/features/shared/components/component-error-boundary', () => ({
    ComponentErrorBoundary: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('/@/renderer/store', () => ({
    usePlaybackType: () => 'web',
    useSettingsStore: (select: (state: { visualizer: typeof fixture.settings }) => unknown) =>
        select({ visualizer: fixture.settings }),
}));
vi.mock('/@/renderer/store/full-screen-player.store', () => ({
    useFullScreenPlayerStore: () => ({}),
    useFullScreenPlayerStoreActions: () => ({ setStore: vi.fn() }),
}));
vi.mock('/@/renderer/store/player.store', () => ({ usePlayerStatus: () => 'playing' }));
vi.mock('/@/shared/components/action-icon/action-icon', () => ({ ActionIcon: () => null }));
vi.mock('/@/shared/components/group/group', () => ({ Group: () => null }));

afterEach(() => {
    cleanup();
    fixture.canvasRemove.mockReset();
    fixture.connectInput.mockReset();
    fixture.create.mockReset();
    fixture.destroy.mockReset();
    fixture.setOptions.mockReset();
});

it('keeps one analyzer through rerenders and settings changes and destroys it on exit', async () => {
    const view = render(<Visualizer />);
    await waitFor(() => expect(fixture.connectInput).toHaveBeenCalledWith(fixture.node));
    view.rerender(<Visualizer />);
    fixture.settings = { ...fixture.settings, audiomotionanalyzer: { maxFPS: 30 } };
    view.rerender(<Visualizer />);
    expect(fixture.create).toHaveBeenCalledOnce();
    expect(fixture.destroy).not.toHaveBeenCalled();
    expect(fixture.setOptions).toHaveBeenLastCalledWith(expect.objectContaining({ maxFPS: 30 }));

    view.unmount();
    expect(fixture.destroy).toHaveBeenCalledOnce();
});

it('recreates the analyzer instance when toggling exclusive mode', async () => {
    fixture.create.mockClear();
    fixture.destroy.mockClear();
    fixture.exclusiveMode = false;

    const view = render(<Visualizer />);
    await waitFor(() => expect(fixture.create).toHaveBeenCalledTimes(1));

    fixture.exclusiveMode = true;
    view.rerender(<Visualizer />);
    await waitFor(() => expect(fixture.destroy).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(fixture.create).toHaveBeenCalledTimes(2));

    fixture.exclusiveMode = false;
    view.rerender(<Visualizer />);
    await waitFor(() => expect(fixture.destroy).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(fixture.create).toHaveBeenCalledTimes(3));

    view.unmount();
});

it('ignores InvalidAccessError when upstream audio nodes disconnect before destroy', async () => {
    fixture.destroy.mockImplementationOnce(() => {
        throw new DOMException(
            "Failed to execute 'disconnect' on 'AudioNode': the given destination is not connected.",
            'InvalidAccessError',
        );
    });

    const view = render(<Visualizer />);
    await waitFor(() => expect(fixture.connectInput).toHaveBeenCalledWith(fixture.node));

    expect(() => view.unmount()).not.toThrow();
    expect(fixture.canvasRemove).toHaveBeenCalledOnce();
});
