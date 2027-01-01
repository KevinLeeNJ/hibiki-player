// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

(globalThis as { React?: typeof React }).React = React;

import { ThemeSettings } from '/@/renderer/features/settings/components/general/theme-settings';
import { SettingOption } from '/@/renderer/features/settings/components/settings-section';

const settingsState = vi.hoisted(() => ({
    followSystemTheme: false,
    theme: 'defaultDark',
}));

vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        isDesktop: () => false,
    };
});

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({
        extra,
        options,
        title,
    }: {
        extra?: React.ReactNode;
        options: SettingOption[];
        title: string;
    }) => (
        <section>
            <h3>{title}</h3>
            {options
                .filter((opt) => !opt.isHidden)
                .map((opt) => (
                    <div key={String(opt.title)}>{opt.title}</div>
                ))}
            {extra}
        </section>
    ),
}));

vi.mock('/@/renderer/store/settings.store', () => ({
    useGeneralSettings: () => settingsState,
    useSettingsStoreActions: () => ({ setSettings: vi.fn() }),
}));

vi.mock('/@/renderer/themes/use-app-theme', () => ({
    useSetColorScheme: () => ({ setColorScheme: vi.fn() }),
}));

vi.mock('/@/shared/components/segmented-control/segmented-control', () => ({
    SegmentedControl: ({
        data,
        value,
    }: {
        data: Array<{ label: string; value: string }>;
        value: string;
    }) => (
        <div
            data-testid="color-scheme-control"
            data-value={value}
            title={data.map((d) => d.value).join(',')}
        />
    ),
}));

vi.mock('/@/shared/components/switch/switch', () => ({
    Switch: () => <input type="checkbox" />,
}));

vi.mock('/@/shared/themes/app-theme', () => ({
    getAppTheme: (theme: string) => ({
        mode: theme === 'defaultLight' ? 'light' : 'dark',
    }),
}));

describe('ThemeSettings under unified Liquid Glass UI', () => {
    afterEach(cleanup);

    it('keeps only color-scheme/system-theme toggles and omits legacy theme controls', () => {
        render(<ThemeSettings />);

        expect(screen.getByText('setting.useSystemTheme')).toBeTruthy();
        expect(screen.getByText('setting.theme')).toBeTruthy();

        expect(screen.queryByText('setting.useThemeAccentColor')).toBeNull();
        expect(screen.queryByText('setting.accentColor')).toBeNull();
        expect(screen.queryByText('setting.useThemePrimaryShade')).toBeNull();
        expect(screen.queryByText('setting.primaryShade')).toBeNull();
        expect(screen.queryByText('setting.customThemes')).toBeNull();
        expect(screen.queryByTestId('styles-settings')).toBeNull();
    });

    it('moves custom CSS into the advanced tab', () => {
        const advancedTabTsx = readFileSync(
            resolve(
                process.cwd(),
                'frontend/renderer/features/settings/components/advanced/advanced-tab.tsx',
            ),
            'utf8',
        );

        expect(advancedTabTsx).toContain('StylesSettings');
    });

    it('removes dead homeFeatureStyle option from application settings', () => {
        const appSettingsTsx = readFileSync(
            resolve(
                process.cwd(),
                'frontend/renderer/features/settings/components/general/application-settings.tsx',
            ),
            'utf8',
        );

        expect(appSettingsTsx).not.toContain('homeFeatureStyle');
    });
});
