import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { useGeneralSettings, useSettingsStoreActions } from '/@/renderer/store/settings.store';
import { useSetColorScheme } from '/@/renderer/themes/use-app-theme';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Switch } from '/@/shared/components/switch/switch';
import { getAppTheme } from '/@/shared/themes/app-theme';
import { AppTheme } from '/@/shared/themes/app-theme-types';

const localSettings = isDesktop() ? (getDesktopBridge()?.localSettings ?? null) : null;

export const ThemeSettings = memo(() => {
    const { t } = useTranslation();
    const settings = useGeneralSettings();
    const { setSettings } = useSettingsStoreActions();
    const { setColorScheme } = useSetColorScheme();

    const colorSchemeMode = getAppTheme(settings.theme).mode ?? 'dark';

    const themeOptions: SettingOption[] = [
        {
            control: (
                <Switch
                    defaultChecked={settings.followSystemTheme}
                    onChange={(e) => {
                        setSettings({
                            general: {
                                followSystemTheme: e.currentTarget.checked,
                            },
                        });

                        if (localSettings) {
                            localSettings.themeSet(
                                e.currentTarget.checked ? 'system' : colorSchemeMode,
                            );
                        }
                    }}
                />
            ),
            description: t('setting.useSystemTheme', {
                context: 'description',
            }),
            isHidden: false,
            title: t('setting.useSystemTheme'),
        },
        {
            control: (
                <SegmentedControl
                    data={[
                        { label: t('setting.themeDark'), value: 'dark' },
                        { label: t('setting.themeLight'), value: 'light' },
                    ]}
                    onChange={(value) => {
                        const mode = value === 'light' ? 'light' : 'dark';
                        const theme =
                            mode === 'light' ? AppTheme.DEFAULT_LIGHT : AppTheme.DEFAULT_DARK;

                        setSettings({
                            general: {
                                theme,
                            },
                        });
                        setColorScheme(mode);

                        if (localSettings) {
                            localSettings.themeSet(mode);
                        }
                    }}
                    size="sm"
                    value={colorSchemeMode}
                />
            ),
            description: t('setting.theme', {
                context: 'description',
            }),
            isHidden: settings.followSystemTheme,
            title: t('setting.theme'),
        },
    ];

    return <SettingsSection options={themeOptions} title={t('page.setting.theme')} />;
});
