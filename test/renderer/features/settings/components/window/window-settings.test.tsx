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
        preventSleepOnPlayback: false,
        preventSuspendOnPlayback: false,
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
        preventSleepOnPlayback: mocks.preventSleepOnPlayback,
        preventSuspendOnPlayback: mocks.preventSuspendOnPlayback,
        startMinimized: false,
        tray: false,
        windowBarStyle: mocks.windowBarStyle,
        windowBarTrackinfo: true,
    }),
}));
vi.mock('/@/shared/components/select/select', () => ({
    Select: ({
        'aria-label': ariaLabel,
        data,
        onChange,
        value,
    }: {
        'aria-label'?: string;
        data: Array<{ label: string; value: string }>;
        onChange: (value: string) => void;
        value: string;
    }) => (
        <select
            aria-label={ariaLabel ?? 'window-bar-style-select'}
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

import { WindowSettings } from '/@/renderer/features/settings/components/window/window-settings';

describe('WindowSettings', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.isMacOS = true;
        mocks.preventSleepOnPlayback = false;
        mocks.preventSuspendOnPlayback = false;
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

    it('merges sleep prevention into a single selector backed by both store keys', () => {
        render(<WindowSettings />);

        const select = screen.getByLabelText('setting.sleepPrevention') as HTMLSelectElement;
        expect(select.value).toBe('off');
        expect(Array.from(select.options).map((o) => o.value)).toEqual([
            'off',
            'system',
            'display',
        ]);

        fireEvent.change(select, { target: { value: 'display' } });
        expect(mocks.setSettings).toHaveBeenCalledWith({
            window: {
                preventSleepOnPlayback: true,
                preventSuspendOnPlayback: false,
            },
        });
        expect(mocks.localSettingsSet).toHaveBeenCalledWith('window.preventSleepOnPlayback', true);
        expect(mocks.localSettingsSet).toHaveBeenCalledWith(
            'window.preventSuspendOnPlayback',
            false,
        );
    });

    it('reflects system sleep prevention as the selected option', () => {
        mocks.preventSuspendOnPlayback = true;
        render(<WindowSettings />);

        const select = screen.getByLabelText('setting.sleepPrevention') as HTMLSelectElement;
        expect(select.value).toBe('system');
    });
});
