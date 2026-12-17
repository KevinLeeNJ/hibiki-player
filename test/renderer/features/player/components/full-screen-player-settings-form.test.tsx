// @vitest-environment jsdom
import type { ReactNode } from 'react';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const openContextModalMock = vi.hoisted(() => vi.fn());

vi.mock('@mantine/modals', () => ({
    openContextModal: openContextModalMock,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('/@/renderer/features/settings/components/general/fullscreen-player-settings', () => ({
    FullscreenPlayerSettings: () => <div data-testid="fullscreen-player-settings" />,
}));
vi.mock('/@/renderer/features/shared/components/list-config-menu', () => ({
    ListConfigBooleanControl: () => <input type="checkbox" />,
    ListConfigTable: ({
        options,
    }: {
        options: Array<{ component: ReactNode; id: string; isHidden?: boolean; label: string }>;
    }) => (
        <div>
            {options
                .filter((option) => !option.isHidden)
                .map((option) => (
                    <div data-testid={`option-${option.id}`} key={option.id}>
                        <span>{option.label}</span>
                        {option.component}
                    </div>
                ))}
        </div>
    ),
}));
vi.mock('/@/renderer/store', () => ({
    PlayerItem: { TITLE: 'title' },
    useFullScreenPlayerStore: () => ({
        coverArtSize: 80,
        playerItemAlignment: 'center',
        titleDisplayType: 'multiLine',
        titleLineCount: 2,
        useImageAspectRatio: true,
    }),
    useFullScreenPlayerStoreActions: () => ({ setStore: vi.fn() }),
    useGeneralSettings: () => ({ playerItems: [] }),
}));
vi.mock('/@/shared/components/fieldset/fieldset', () => ({
    Fieldset: ({ children, legend }: { children: ReactNode; legend?: string }) => (
        <fieldset>
            {legend && <legend>{legend}</legend>}
            {children}
        </fieldset>
    ),
}));
vi.mock('/@/shared/components/number-input/number-input', () => ({ NumberInput: () => null }));
vi.mock('/@/shared/components/segmented-control/segmented-control', () => ({
    SegmentedControl: () => null,
}));
vi.mock('/@/shared/components/select/select', () => ({ Select: () => null }));
vi.mock('/@/shared/components/slider/slider', () => ({
    Slider: ({
        defaultValue,
        label,
        marks,
    }: {
        defaultValue: number;
        label?: (value: number) => string;
        marks?: Array<{ label: string; value: number }>;
    }) => (
        <div data-testid="slider">
            <span>{label?.(defaultValue)}</span>
            {marks?.map((mark) => (
                <span key={mark.value}>{mark.label}</span>
            ))}
        </div>
    ),
}));
vi.mock('/@/shared/components/stack/stack', () => ({
    Stack: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

import { openLyricsSettingsModal } from '/@/renderer/features/lyrics/utils/open-lyrics-settings-modal';
import { FullScreenPlayerSettingsForm } from '/@/renderer/features/player/components/full-screen-player-settings-form';
import { openFullScreenPlayerSettingsModal } from '/@/renderer/features/player/utils/open-full-screen-player-settings-modal';
import { openVisualizerSettingsModal } from '/@/renderer/features/player/utils/open-visualizer-settings-modal';
import { QUICK_SETTINGS_MODAL_PROPS } from '/@/renderer/features/shared/utils/quick-settings-modal';

describe('FullScreenPlayerSettingsForm', () => {
    afterEach(() => {
        cleanup();
        openContextModalMock.mockReset();
    });

    it('removes dead background options and keeps only active layout controls', () => {
        render(<FullScreenPlayerSettingsForm />);

        expect(screen.queryByTestId('option-dynamicBackground')).toBeNull();
        expect(screen.queryByTestId('option-dynamicIsImage')).toBeNull();
        expect(screen.queryByTestId('option-dynamicImageBlur')).toBeNull();
        expect(screen.queryByTestId('option-opacity')).toBeNull();

        expect(screen.getByTestId('option-useImageAspectRatio')).toBeTruthy();
        expect(screen.getByTestId('option-coverArtSize')).toBeTruthy();
        expect(screen.getByTestId('option-playerItemAlignment')).toBeTruthy();
        expect(screen.getByTestId('option-titleDisplayType')).toBeTruthy();
        expect(screen.getByTestId('option-titleLineCount')).toBeTruthy();
        expect(screen.getByTestId('fullscreen-player-settings')).toBeTruthy();
    });

    it('renders cover art size in percent instead of pixels', () => {
        render(<FullScreenPlayerSettingsForm />);

        const coverArtSlider = screen
            .getByTestId('option-coverArtSize')
            .querySelector('[data-testid="slider"]') as HTMLElement;

        expect(coverArtSlider.textContent).toContain('80%');
        expect(coverArtSlider.textContent).toContain('60%');
        expect(coverArtSlider.textContent).toContain('100%');
        expect(coverArtSlider.textContent).not.toContain('px');
    });

    it('renders section legends matching the unified quick-settings fieldset style', () => {
        render(<FullScreenPlayerSettingsForm />);

        expect(screen.getByText('page.setting.fullscreenPlayer')).toBeTruthy();
        expect(screen.getByText('page.setting.playerItems')).toBeTruthy();
    });

    it('opens all quick-settings modals with unified headerless props', () => {
        openLyricsSettingsModal('default');
        openFullScreenPlayerSettingsModal();
        openVisualizerSettingsModal();

        expect(openContextModalMock).toHaveBeenCalledTimes(3);
        for (const [callArgs] of openContextModalMock.mock.calls) {
            expect(callArgs).toMatchObject(QUICK_SETTINGS_MODAL_PROPS);
            expect(callArgs.title).toBeUndefined();
            expect(callArgs.withCloseButton).toBe(false);
        }
    });
});
