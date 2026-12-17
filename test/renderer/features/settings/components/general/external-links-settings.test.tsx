// @vitest-environment jsdom
import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    setSettings: vi.fn(),
    settings: {
        externalLinks: true,
        lastFM: true,
        listenBrainz: false,
        musicBrainz: true,
        nativeSpotify: false,
        qobuz: false,
        spotify: false,
    },
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({ options }: { options: SettingOption[] }) =>
        options
            .filter((o) => !o.isHidden)
            .map((o) => (
                <div key={o.title}>
                    <span>{o.title}</span>
                    {o.control}
                </div>
            )),
}));
vi.mock('/@/renderer/store/settings.store', () => ({
    useGeneralSettings: () => state.settings,
    useSettingsStoreActions: () => ({ setSettings: state.setSettings }),
}));
vi.mock('/@/shared/components/multi-select/multi-select', () => ({
    MultiSelect: ({
        data,
        onChange,
        value,
    }: {
        data: Array<{ label: string; value: string }>;
        onChange: (values: string[]) => void;
        value: string[];
    }) => (
        <div data-testid="external-link-services" data-value={value.join(',')}>
            {data.map((option) => (
                <span key={option.value}>{option.label}</span>
            ))}
            <button
                onClick={() =>
                    onChange(['lastFM', 'listenBrainz', 'musicBrainz', 'qobuz', 'spotify'])
                }
                type="button"
            >
                select-all
            </button>
        </div>
    ),
}));
vi.mock('/@/shared/components/switch/switch', () => ({
    Switch: ({ defaultChecked }: { defaultChecked?: boolean }) => (
        <input defaultChecked={defaultChecked} type="checkbox" />
    ),
}));

import { ExternalLinksSettings } from '/@/renderer/features/settings/components/general/external-links-settings';

describe('ExternalLinksSettings', () => {
    beforeEach(() => {
        state.setSettings.mockReset();
        state.settings = {
            externalLinks: true,
            lastFM: true,
            listenBrainz: false,
            musicBrainz: true,
            nativeSpotify: false,
            qobuz: false,
            spotify: false,
        };
    });

    afterEach(cleanup);

    it('replaces individual service switches with a single multi-select', () => {
        render(<ExternalLinksSettings />);

        const multiSelect = screen.getByTestId('external-link-services');
        expect(multiSelect.getAttribute('data-value')).toBe('lastFM,musicBrainz');
        expect(screen.getByText('setting.lastfm')).toBeTruthy();
        expect(screen.getByText('setting.listenbrainz')).toBeTruthy();
        expect(screen.getByText('setting.musicbrainz')).toBeTruthy();
        expect(screen.getByText('setting.qobuz')).toBeTruthy();
        expect(screen.getByText('setting.spotify')).toBeTruthy();
        expect(screen.queryByText('setting.nativeSpotify')).toBeNull();
    });

    it('updates all service keys when selection changes', () => {
        render(<ExternalLinksSettings />);

        fireEvent.click(screen.getByText('select-all'));

        expect(state.setSettings).toHaveBeenCalledWith({
            general: expect.objectContaining({
                lastFM: true,
                listenBrainz: true,
                musicBrainz: true,
                qobuz: true,
                spotify: true,
            }),
        });
    });

    it('hides service selector and native Spotify when not applicable', () => {
        state.settings.externalLinks = false;
        render(<ExternalLinksSettings />);

        expect(screen.queryByTestId('external-link-services')).toBeNull();
        expect(screen.queryByText('setting.nativeSpotify')).toBeNull();
    });

    it('shows native Spotify only when external links and Spotify are enabled', () => {
        state.settings.spotify = true;
        render(<ExternalLinksSettings />);

        expect(screen.getByText('setting.nativeSpotify')).toBeTruthy();
    });
});
