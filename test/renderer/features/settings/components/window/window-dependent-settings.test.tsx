// @vitest-environment jsdom
import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => {
    Reflect.set(window, 'api', {
        remote: {
            updatePassword: vi.fn(),
            updateUsername: vi.fn(),
        },
    });
    return {
        discord: {
            clientId: '',
            displayType: 'feishin',
            enabled: false,
            linkType: 'none',
            showAsListening: false,
            showPaused: false,
            showServerImage: false,
            showStateIcon: false,
        },
        general: {
            lastfmApiKey: '',
        },
        remote: {
            enabled: false,
            password: '',
            port: 3564,
            username: '',
        },
    };
});

vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        isDesktop: () => true,
    };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({ options }: { options: SettingOption[] }) =>
        options.filter((o) => !o.isHidden).map((o) => <div key={o.title}>{o.title}</div>),
}));
vi.mock('/@/renderer/store', () => ({
    DiscordDisplayType: { ARTIST_NAME: 'artist_name', FEISHIN: 'feishin', SONG_NAME: 'song_name' },
    DiscordLinkType: { LAST_FM: 'last_fm', MBZ: 'mbz', MBZ_LAST_FM: 'mbz_last_fm', NONE: 'none' },
    useDiscordSettings: () => state.discord,
    useGeneralSettings: () => state.general,
    useRemoteSettings: () => state.remote,
    useSettingsStoreActions: () => ({ setSettings: vi.fn() }),
}));
vi.mock('/@/shared/components/number-input/number-input', () => ({ NumberInput: () => null }));
vi.mock('/@/shared/components/select/select', () => ({ Select: () => null }));
vi.mock('/@/shared/components/switch/switch', () => ({ Switch: () => null }));
vi.mock('/@/shared/components/text-input/text-input', () => ({ TextInput: () => null }));
vi.mock('/@/shared/components/text/text', () => ({
    Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));
vi.mock('/@/shared/components/toast/toast', () => ({ toast: { error: vi.fn(), warn: vi.fn() } }));

import { DiscordSettings } from '/@/renderer/features/settings/components/window/discord-settings';
import { RemoteSettings } from '/@/renderer/features/settings/components/window/remote-settings';

describe('DiscordSettings conditional visibility', () => {
    beforeEach(() => {
        state.discord.enabled = false;
    });

    afterEach(cleanup);

    it('hides all Discord sub-options when rich presence is disabled', () => {
        render(<DiscordSettings />);

        expect(screen.getByText('setting.discordRichPresence')).toBeTruthy();
        expect(screen.queryByText('setting.discordApplicationId')).toBeNull();
        expect(screen.queryByText('setting.discordPausedStatus')).toBeNull();
        expect(screen.queryByText('setting.discordStateIcon')).toBeNull();
        expect(screen.queryByText('setting.discordListening')).toBeNull();
        expect(screen.queryByText('setting.discordDisplayType')).toBeNull();
        expect(screen.queryByText('setting.discordLinkType')).toBeNull();
        expect(screen.queryByText('setting.discordServeImage')).toBeNull();
        expect(screen.queryByText('setting.lastfmApiKey')).toBeNull();
    });

    it('shows Discord sub-options when rich presence is enabled', () => {
        state.discord.enabled = true;
        render(<DiscordSettings />);

        expect(screen.getByText('setting.discordApplicationId')).toBeTruthy();
        expect(screen.getByText('setting.discordPausedStatus')).toBeTruthy();
        expect(screen.getByText('setting.discordDisplayType')).toBeTruthy();
        expect(screen.getByText('setting.lastfmApiKey')).toBeTruthy();
    });
});

describe('RemoteSettings conditional visibility', () => {
    beforeEach(() => {
        state.remote.enabled = false;
    });

    afterEach(cleanup);

    it('hides port and credentials when remote control is disabled', () => {
        render(<RemoteSettings />);

        expect(screen.getByText('setting.enableRemote')).toBeTruthy();
        expect(screen.queryByText('setting.remotePort')).toBeNull();
        expect(screen.queryByText('setting.remoteUsername')).toBeNull();
        expect(screen.queryByText('setting.remotePassword')).toBeNull();
    });

    it('shows port and credentials when remote control is enabled', () => {
        state.remote.enabled = true;
        render(<RemoteSettings />);

        expect(screen.getByText('setting.remotePort')).toBeTruthy();
        expect(screen.getByText('setting.remoteUsername')).toBeTruthy();
        expect(screen.getByText('setting.remotePassword')).toBeTruthy();
    });
});
