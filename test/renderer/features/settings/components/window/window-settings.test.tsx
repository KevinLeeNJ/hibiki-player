// @vitest-environment jsdom
import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Platform } from '/@/shared/types/types';

const mocks = vi.hoisted(() => {
    const state = {
        localSettingsSet: vi.fn(),
        preventSleepOnPlayback: false,
        preventSuspendOnPlayback: false,
        setSettings: vi.fn(),
        tray: false,
    };
    vi.stubGlobal('api', {
        localSettings: {
            set: state.localSettingsSet,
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
vi.mock('/@/renderer/store', () => ({
    useSettingsStoreActions: () => ({ setSettings: mocks.setSettings }),
    useWindowSettings: () => ({
        exitToTray: false,
        minimizeToTray: false,
        preventSleepOnPlayback: mocks.preventSleepOnPlayback,
        preventSuspendOnPlayback: mocks.preventSuspendOnPlayback,
        startMinimized: false,
        tray: mocks.tray,
        windowBarStyle: Platform.MACOS,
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
            aria-label={ariaLabel ?? 'unnamed-select'}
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
    Switch: (props: React.InputHTMLAttributes<HTMLInputElement>) => (
        <input {...props} type="checkbox" />
    ),
}));

import { WindowSettings } from '/@/renderer/features/settings/components/window/window-settings';

describe('WindowSettings', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.tray = false;
        mocks.preventSleepOnPlayback = false;
        mocks.preventSuspendOnPlayback = false;
    });

    afterEach(cleanup);

    it('persists tray switches and clears all dependent settings when disabling the tray', () => {
        mocks.tray = true;
        render(<WindowSettings />);
        fireEvent.click(screen.getByLabelText('Toggle minimize to tray'));
        expect(mocks.localSettingsSet).toHaveBeenCalledWith('window_minimize_to_tray', true);
        expect(mocks.setSettings).toHaveBeenCalledWith({ window: { minimizeToTray: true } });

        fireEvent.click(screen.getByLabelText('toggle hiding tray'));
        expect(mocks.setSettings).toHaveBeenLastCalledWith({
            window: {
                exitToTray: false,
                minimizeToTray: false,
                startMinimized: false,
                tray: false,
            },
        });
        for (const key of ['enable_tray', 'exit_to_tray', 'minimize_to_tray', 'start_minimized']) {
            expect(mocks.localSettingsSet).toHaveBeenCalledWith('window_' + key, false);
        }
    });

    it('does not expose a window bar style selector (always follows native OS chrome)', () => {
        render(<WindowSettings />);
        expect(screen.queryByLabelText('unnamed-select')).toBeNull();
        expect(screen.getAllByRole('combobox')).toHaveLength(1);
        expect(screen.getByLabelText('setting.sleepPrevention')).toBeTruthy();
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
