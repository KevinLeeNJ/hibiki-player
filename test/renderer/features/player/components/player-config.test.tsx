import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
    Object.defineProperty(window, 'matchMedia', {
        value: vi.fn().mockImplementation((query: string) => ({
            addEventListener: vi.fn(),
            addListener: vi.fn(),
            dispatchEvent: vi.fn(),
            matches: false,
            media: query,
            onchange: null,
            removeEventListener: vi.fn(),
            removeListener: vi.fn(),
        })),
        writable: true,
    });
    globalThis.ResizeObserver = class ResizeObserver {
        disconnect = vi.fn();
        observe = vi.fn();
        unobserve = vi.fn();
    };
});

afterEach(() => {
    cleanup();
});

import { PlayerConfig } from '/@/renderer/features/player/components/player-config';
import { PlayerStyle, PlayerType } from '/@/shared/types/types';

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => null,
    isDesktop: () => true,
}));

vi.mock('/@/renderer/features/settings/components/playback/audio-settings', () => ({
    getDefaultAudioDevice: () => 'default',
    selectAudioDestination: vi.fn(),
    useAudioDevices: () => [{ label: 'Default', value: 'default' }],
}));

vi.mock('/@/renderer/features/player/components/transition-config', () => ({
    CrossfadeDurationConfig: () => <div data-testid="crossfade-duration" />,
    CrossfadeStyleConfig: () => <div data-testid="crossfade-style" />,
    TransitionTypeConfig: () => <div data-testid="transition-type" />,
}));

vi.mock('/@/renderer/store', () => ({
    usePlaybackType: () => PlayerType.LOCAL,
    usePlayerActions: () => ({ setSpeed: vi.fn() }),
    usePlayerProperties: () => ({
        crossfadeDuration: 5,
        transitionType: PlayerStyle.GAPLESS,
    }),
    usePlayerSongProperties: () => ({}),
    usePlayerSpeed: () => 1.25,
    usePlayerStatus: () => 'paused',
    useSideQueueType: () => 'sideQueue',
}));

vi.mock('/@/renderer/features/player/hooks/use-visualizer-exclusive-blocked', () => ({
    useVisualizerBlockReason: () => null,
    useVisualizerExclusiveBlocked: () => false,
}));

vi.mock('/@/renderer/store/settings.store', () => ({
    useCombinedLyricsAndVisualizer: () => false,
    useMicrotonalPitchControls: () => false,
    usePlaybackSettings: () => ({
        nativeAudioDeviceId: 'default',
        preservePitch: true,
        type: PlayerType.LOCAL,
    }),
    useSettingsStore: (selector: (s: unknown) => unknown) =>
        selector({
            playback: {
                preservePitch: true,
            },
        }),
    useSettingsStoreActions: () => ({ setSettings: vi.fn() }),
    useShowLyricsInSidebar: () => true,
    useShowQueueInSidebar: () => true,
    useShowVisualizerInSidebar: () => true,
}));

describe('PlayerConfig compact popover', () => {
    it('renders all 4 compact groups with a live speed readout and keeps compact rows horizontal at 456px', async () => {
        render(
            <MantineProvider>
                <PlayerConfig />
            </MantineProvider>,
        );

        const trigger = document.querySelector('[data-tour="playerbar-config"]') as HTMLElement;
        expect(trigger).not.toBeNull();
        fireEvent.click(trigger);

        expect(await screen.findByText('player.quickSettings.audio')).not.toBeNull();
        expect(screen.getByText('player.quickSettings.transition')).not.toBeNull();
        expect(screen.getByText('player.quickSettings.speed')).not.toBeNull();
        expect(screen.getByText('player.quickSettings.sidebar')).not.toBeNull();
        expect(screen.getByText('1.25×')).not.toBeNull();

        const settingRowCss = readFileSync(
            resolve(
                process.cwd(),
                'frontend/renderer/features/settings/components/primitives/setting-row.module.css',
            ),
            'utf8',
        );
        expect(settingRowCss).toContain('.row:not(.row-compact)');
        expect(settingRowCss).toContain('@container (width <= 340px)');
    });
});
