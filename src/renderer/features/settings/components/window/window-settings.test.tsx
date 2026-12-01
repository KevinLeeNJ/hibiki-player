// @vitest-environment jsdom
import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Platform } from '/@/shared/types/types';

const mocks = vi.hoisted(() => {
    const state = {
        isMacOS: true,
        localSettingsSet: vi.fn(),
        openRestartRequiredToast: vi.fn(),
        setSettings: vi.fn(),
        windowBarStyle: 'macos' as Platform,
    };
    vi.stubGlobal('api', {
        localSettings: {
            set: state.localSettingsSet,
        },
        utils: {
            isMacOS: () => state.isMacOS,
        },
    });
    return state;
});

vi.mock('is-electron', () => ({ default: () => true }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({ options }: { options: SettingOption[] }) =>
        options
            .filter((o) => !o.isHidden)
            .map(({ control, title }) => <div key={title}>{control}</div>),
}));
vi.mock('/@/renderer/features/settings/restart-toast', () => ({
    openRestartRequiredToast: mocks.openRestartRequiredToast,
}));
vi.mock('/@/renderer/store', () => ({
    useSettingsStoreActions: () => ({ setSettings: mocks.setSettings }),
    useWindowSettings: () => ({
        exitToTray: false,
        minimizeToTray: false,
        preventSleepOnPlayback: false,
        preventSuspendOnPlayback: false,
        startMinimized: false,
        tray: false,
        windowBarStyle: mocks.windowBarStyle,
        windowBarTrackinfo: true,
    }),
}));
vi.mock('/@/shared/components/select/select', () => ({
    Select: ({
        data,
        onChange,
        value,
    }: {
        data: Array<{ label: string; value: string }>;
        onChange: (value: string) => void;
        value: string;
    }) => (
        <select
            aria-label="window-bar-style-select"
            onChange={(e) => onChange(e.currentTarget.value)}
            value={value}
        >
            {data.map((d) => (
                <option key={d.value} value={d.value}>
                    {d.label}
                </option>
            ))}
        </select>
    ),
}));
vi.mock('/@/shared/components/switch/switch', () => ({
    Switch: () => <input type="checkbox" />,
}));

import { WindowSettings } from './window-settings';

describe('WindowSettings', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.isMacOS = true;
        mocks.windowBarStyle = Platform.MACOS;
    });

    afterEach(cleanup);

    it('uses lowercase macos value for Platform.MACOS and prompts restart on macOS bar switch', () => {
        expect(Platform.MACOS).toBe('macos');

        render(<WindowSettings />);
        const select = screen.getByLabelText('window-bar-style-select') as HTMLSelectElement;
        expect(select.value).toBe('macos');

        fireEvent.change(select, { target: { value: Platform.WINDOWS } });
        expect(mocks.openRestartRequiredToast).toHaveBeenCalledTimes(1);
        expect(mocks.localSettingsSet).toHaveBeenCalledWith(
            'window_window_bar_style',
            Platform.WINDOWS,
        );

        mocks.windowBarStyle = Platform.WEB;
        cleanup();
        render(<WindowSettings />);
        const selectWeb = screen.getByLabelText('window-bar-style-select') as HTMLSelectElement;
        fireEvent.change(selectWeb, { target: { value: Platform.MACOS } });
        expect(mocks.openRestartRequiredToast).toHaveBeenCalledTimes(2);
    });
});
