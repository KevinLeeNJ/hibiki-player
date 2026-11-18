import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';

// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { AudioSettings } from './audio-settings';

import { PlayerStatus, PlayerType } from '/@/shared/types/types';

const platform = vi.hoisted(() => ({ desktop: false }));
vi.mock('is-electron', () => ({ default: () => platform.desktop }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('./native-output-settings', () => ({ NativeOutputSettings: () => null }));
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({ options }: { options: SettingOption[] }) =>
        options
            .filter(({ isHidden }) => !isHidden)
            .map(({ title }) => <div key={title}>{title}</div>),
}));
vi.mock('/@/renderer/store', () => ({
    useCurrentServer: () => undefined,
    usePlayerStatus: () => PlayerStatus.PAUSED,
    useSettingsStore: vi.fn(),
}));
vi.mock('/@/renderer/store/settings.store', () => ({
    usePlaybackSettings: () => ({ type: PlayerType.WEB, webAudio: false }),
    usePlaybackType: () => PlayerType.WEB,
    useSettingsStoreActions: () => ({ setSettings: vi.fn() }),
}));
vi.mock('/@/shared/api/utils', () => ({ hasFeature: () => false }));
vi.mock('/@/shared/components/select/select', () => ({ Select: () => null }));
vi.mock('/@/shared/components/switch/switch', () => ({ Switch: () => null }));
vi.mock('/@/shared/components/toast/toast', () => ({ toast: { error: vi.fn() } }));

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

it.each([false, true])('exposes the Web Audio toggle only in browser (desktop=%s)', (desktop) => {
    platform.desktop = desktop;
    vi.stubGlobal('api', {
        hostBridge: { backend: { listOutputDevices: () => new Promise(() => {}) } },
    });
    render(<AudioSettings />);
    expect(Boolean(screen.queryByText('setting.webAudio'))).toBe(!desktop);
});
