import type { StreamingPlatform } from '/@/shared/backend/streaming';

import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { UserSourceSettings } from './user-source-settings';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { ALL_STREAMING_PLATFORMS } from '/@/renderer/features/settings/utils/region-presets';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { useOnlineSearchSettings, useSettingsStoreActions } from '/@/renderer/store';
import { MultiSelect } from '/@/shared/components/multi-select/multi-select';
import { Switch } from '/@/shared/components/switch/switch';

export const OnlineSearchSettings = memo(() => {
    const { t } = useTranslation();
    const settings = useOnlineSearchSettings();
    const { setSettings } = useSettingsStoreActions();

    const update = (patch: Partial<typeof settings>) =>
        setSettings({ onlineSearch: { ...settings, ...patch } });

    const platformOptions = useMemo(
        () =>
            ALL_STREAMING_PLATFORMS.map((code) => ({
                label: t(`setting.onlineSearch.platforms.${code}`),
                value: code,
            })),
        [t],
    );

    if (!isDesktop()) {
        return null;
    }

    const options: SettingOption[] = [
        {
            control: (
                <Switch
                    aria-label={t('setting.onlineSearch.enabled')}
                    checked={settings.enabled}
                    onChange={(e) => update({ enabled: e.currentTarget.checked })}
                />
            ),
            description: t('setting.onlineSearch.enabled_description'),
            title: t('setting.onlineSearch.enabled'),
        },
        {
            control: (
                <Switch
                    aria-label={t('setting.onlineSearch.mixIntoLibrary')}
                    checked={settings.mixIntoLibrary !== false}
                    onChange={(e) => update({ mixIntoLibrary: e.currentTarget.checked })}
                />
            ),
            description: t('setting.onlineSearch.mixIntoLibrary_description'),
            isHidden: !settings.enabled,
            title: t('setting.onlineSearch.mixIntoLibrary'),
        },
        {
            control: (
                <MultiSelect
                    aria-label={t('setting.onlineSearch.enabledPlatforms')}
                    clearable
                    data={platformOptions}
                    onChange={(values: string[]) =>
                        update({ platforms: values as StreamingPlatform[] })
                    }
                    value={settings.platforms}
                    width={300}
                />
            ),
            description: t('setting.onlineSearch.enabledPlatforms_description'),
            isHidden: !settings.enabled,
            title: t('setting.onlineSearch.enabledPlatforms'),
        },
    ];

    const api = getDesktopBridge()?.hostBridge?.streaming?.userSources;
    return (
        <>
            <SettingsSection options={options} title={t('setting.onlineSearch.sectionTitle')} />
            {settings.enabled && api && <UserSourceSettings api={api} />}
        </>
    );
});
