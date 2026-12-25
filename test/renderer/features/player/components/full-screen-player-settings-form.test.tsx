// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const openContextModalMock = vi.hoisted(() => vi.fn());

vi.mock('@mantine/modals', () => ({
    openContextModal: openContextModalMock,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('/@/renderer/features/settings/components/general/fullscreen-player-settings', () => ({
    FullscreenPlayerSettings: () => <div data-testid="fullscreen-player-settings" />,
}));
vi.mock('/@/renderer/store', () => ({
    PlayerItem: { TITLE: 'title' },
    useFullScreenPlayerStore: (selector?: (s: Record<string, unknown>) => unknown) => {
        const snapshot = {
            coverArtSize: 80,
            playerItemAlignment: 'center',
            titleDisplayType: 'multiLine',
            titleLineCount: 2,
            useImageAspectRatio: true,
        };
        return selector ? selector(snapshot) : snapshot;
    },
    useFullScreenPlayerStoreActions: () => ({ setStore: vi.fn() }),
    useGeneralSettings: () => ({ playerItems: [] }),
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
import { openLyricsSettingsModal } from '/@/renderer/features/lyrics/utils/open-lyrics-settings-modal';
import { FullScreenPlayerSettingsForm } from '/@/renderer/features/player/components/full-screen-player-settings-form';
import { openFullScreenPlayerSettingsModal } from '/@/renderer/features/player/utils/open-full-screen-player-settings-modal';
import { QUICK_SETTINGS_MODAL_PROPS } from '/@/renderer/features/shared/utils/quick-settings-modal';

const renderForm = () => {
    render(
        <MantineProvider env="test">
            <FullScreenPlayerSettingsForm />
        </MantineProvider>,
    );
};

describe('FullScreenPlayerSettingsForm', () => {
    beforeEach(() => {
        vi.stubGlobal('matchMedia', () => ({
            addEventListener: vi.fn(),
            matches: false,
            removeEventListener: vi.fn(),
        }));
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        cleanup();
        openContextModalMock.mockReset();
    });

    it('removes dead background options and keeps only active layout controls', () => {
        renderForm();

        for (const key of ['dynamicBackground', 'dynamicIsImage', 'dynamicImageBlur', 'opacity']) {
            expect(screen.queryAllByText(`page.fullscreenPlayer.config.${key}`)).toHaveLength(0);
        }
        for (const key of [
            'useImageAspectRatio',
            'coverArtSize',
            'playerItemAlignment',
            'titleDisplayType',
            'titleLineCount',
        ]) {
            expect(
                screen.getAllByText(`page.fullscreenPlayer.config.${key}`).length,
            ).toBeGreaterThan(0);
        }
        expect(screen.getByTestId('fullscreen-player-settings')).toBeTruthy();
    });

    it('renders cover art size in percent instead of pixels', () => {
        renderForm();

        const coverArtSlider = screen.getByTestId('slider');

        expect(coverArtSlider.textContent).toContain('80%');
        expect(coverArtSlider.textContent).toContain('60%');
        expect(coverArtSlider.textContent).toContain('100%');
        expect(coverArtSlider.textContent).not.toContain('px');
    });

    it('renders the quick settings title without duplicating it on the first card', () => {
        renderForm();

        expect(screen.getAllByText('page.setting.fullscreenPlayer')).toHaveLength(1);
        expect(screen.getByText('page.setting.playerItems')).toBeTruthy();
    });

    it('opens all quick-settings modals with unified headerless props', () => {
        openLyricsSettingsModal('default');
        openFullScreenPlayerSettingsModal();

        expect(openContextModalMock).toHaveBeenCalledTimes(2);
        for (const [callArgs] of openContextModalMock.mock.calls) {
            expect(callArgs).toMatchObject(QUICK_SETTINGS_MODAL_PROPS);
            expect(callArgs.title).toBeUndefined();
            expect(callArgs.withCloseButton).toBe(false);
        }
    });
});
