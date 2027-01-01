// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const setSettings = vi.fn();
let currentSettings = {
    enabled: true,
    mixIntoLibrary: true,
    platforms: ['wy', 'tx'],
};

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => undefined,
    isDesktop: () => true,
}));
vi.mock('/@/renderer/store', () => ({
    useOnlineSearchSettings: () => currentSettings,
    useSettingsStoreActions: () => ({ setSettings }),
}));
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({
        options,
    }: {
        options: Array<{ control: React.ReactNode; isHidden?: boolean; title: string }>;
    }) => (
        <div>
            {options
                .filter((option) => !option.isHidden)
                .map((option) => (
                    <div key={option.title}>
                        <span>{option.title}</span>
                        {option.control}
                    </div>
                ))}
        </div>
    ),
}));
vi.mock('/@/shared/components/multi-select/multi-select', () => ({
    MultiSelect: () => null,
}));
vi.mock('/@/shared/components/switch/switch', () => ({
    Switch: ({
        'aria-label': ariaLabel,
        checked,
        onChange,
    }: {
        'aria-label'?: string;
        checked: boolean;
        onChange: (event: { currentTarget: { checked: boolean } }) => void;
    }) => (
        <input
            aria-label={ariaLabel}
            checked={checked}
            onChange={(e) => onChange({ currentTarget: { checked: e.target.checked } })}
            type="checkbox"
        />
    ),
}));

import { OnlineSearchSettings } from '/@/renderer/features/settings/components/general/online-search-settings';

describe('OnlineSearchSettings mixIntoLibrary toggle', () => {
    afterEach(() => {
        cleanup();
    });

    beforeEach(() => {
        setSettings.mockReset();
        currentSettings = {
            enabled: true,
            mixIntoLibrary: true,
            platforms: ['wy', 'tx'],
        };
    });

    it('renders and toggles mixIntoLibrary when online search is enabled', () => {
        render(<OnlineSearchSettings />);
        const toggle = screen.getByLabelText(
            'setting.onlineSearch.mixIntoLibrary',
        ) as HTMLInputElement;
        expect(toggle.checked).toBe(true);
        fireEvent.click(toggle);
        expect(setSettings).toHaveBeenCalledWith({
            onlineSearch: {
                enabled: true,
                mixIntoLibrary: false,
                platforms: ['wy', 'tx'],
            },
        });
    });

    it('hides mixIntoLibrary toggle when online search is disabled', () => {
        currentSettings = { ...currentSettings, enabled: false };
        render(<OnlineSearchSettings />);
        expect(screen.queryByLabelText('setting.onlineSearch.mixIntoLibrary')).toBeNull();
    });
});
