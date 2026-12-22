// @vitest-environment jsdom
import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    localSettingsSet: vi.fn(),
    passwordStore: undefined as string | undefined,
    setSettings: vi.fn(),
}));

vi.stubGlobal('api', {
    localSettings: {
        set: mocks.localSettingsSet,
    },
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
    useGeneralSettings: () => ({ passwordStore: mocks.passwordStore }),
    useSettingsStoreActions: () => ({ setSettings: mocks.setSettings }),
}));
vi.mock('/@/shared/components/select/select', () => ({
    Select: ({
        data,
        defaultValue,
        onChange,
    }: {
        data: Array<{ label: string; value: string }>;
        defaultValue: string;
        onChange: (value: string) => void;
    }) => (
        <select
            aria-label="password-store-select"
            defaultValue={defaultValue}
            onChange={(e) => onChange(e.currentTarget.value)}
        >
            {data.map((d) => (
                <option key={d.value} value={d.value}>
                    {d.label}
                </option>
            ))}
        </select>
    ),
}));

import { PasswordSettings } from '/@/renderer/features/settings/components/window/password-settings';

describe('PasswordSettings', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.passwordStore = undefined;
    });

    afterEach(cleanup);

    it('defaults to hyphenated gnome-libsecret and normalizes legacy gnome_libsecret', () => {
        mocks.passwordStore = 'gnome_libsecret';
        render(<PasswordSettings />);

        const select = screen.getByLabelText('password-store-select') as HTMLSelectElement;
        expect(select.value).toBe('gnome-libsecret');

        fireEvent.change(select, { target: { value: 'kwallet5' } });
        fireEvent.change(select, { target: { value: 'gnome-libsecret' } });

        expect(mocks.localSettingsSet).toHaveBeenLastCalledWith(
            'password_store',
            'gnome-libsecret',
        );
    });
});
