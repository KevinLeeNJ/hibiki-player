// @vitest-environment jsdom
import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    setSettings: vi.fn(),
    settings: {
        bilibili: false,
        externalLinks: true,
        kugou: false,
        kuwo: false,
        lastFM: true,
        listenBrainz: false,
        migu: false,
        musicBrainz: true,
        nativeSpotify: false,
        netease: true,
        qobuz: false,
        qqMusic: false,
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
            <button onClick={() => onChange([])} type="button">
                clear-all
            </button>
            {data.map((option) => (
                <span key={option.value}>{option.label}</span>
            ))}
            <button
                onClick={() =>
                    onChange([
                        'netease',
                        'qqMusic',
                        'kugou',
                        'kuwo',
                        'migu',
                        'bilibili',
                        'lastFM',
                        'listenBrainz',
                        'musicBrainz',
                        'qobuz',
                        'spotify',
                    ])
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
            bilibili: false,
            externalLinks: true,
            kugou: false,
            kuwo: false,
            lastFM: true,
            listenBrainz: false,
            migu: false,
            musicBrainz: true,
            nativeSpotify: false,
            netease: true,
            qobuz: false,
            qqMusic: false,
            spotify: false,
        };
    });

    afterEach(cleanup);

    it('renders all international and domestic platforms in a single multi-select', () => {
        render(<ExternalLinksSettings />);

        const multiSelect = screen.getByTestId('external-link-services');
        expect(multiSelect.getAttribute('data-value')).toBe('netease,lastFM,musicBrainz');
        expect(screen.getByText('setting.netease')).toBeTruthy();
        expect(screen.getByText('setting.qqMusic')).toBeTruthy();
        expect(screen.getByText('setting.kugou')).toBeTruthy();
        expect(screen.getByText('setting.kuwo')).toBeTruthy();
        expect(screen.getByText('setting.migu')).toBeTruthy();
        expect(screen.getByText('setting.bilibili')).toBeTruthy();
        expect(screen.getByText('setting.lastfm')).toBeTruthy();
        expect(screen.getByText('setting.listenbrainz')).toBeTruthy();
        expect(screen.getByText('setting.musicbrainz')).toBeTruthy();
        expect(screen.getByText('setting.qobuz')).toBeTruthy();
        expect(screen.getByText('setting.spotify')).toBeTruthy();
        expect(screen.queryByText('setting.nativeSpotify')).toBeNull();
    });

    it('clears service flags without disabling external links or resetting native Spotify', () => {
        state.settings.nativeSpotify = true;
        render(<ExternalLinksSettings />);
        fireEvent.click(screen.getByText('clear-all'));
        expect(state.setSettings).toHaveBeenCalledWith({
            general: { ...state.settings, lastFM: false, musicBrainz: false, netease: false },
        });
    });
    it('updates all service keys when selection changes', () => {
        render(<ExternalLinksSettings />);

        fireEvent.click(screen.getByText('select-all'));

        expect(state.setSettings).toHaveBeenCalledWith({
            general: expect.objectContaining({
                bilibili: true,
                kugou: true,
                kuwo: true,
                lastFM: true,
                listenBrainz: true,
                migu: true,
                musicBrainz: true,
                netease: true,
                qobuz: true,
                qqMusic: true,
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
