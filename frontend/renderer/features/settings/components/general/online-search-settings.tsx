import type { StreamingPlatform } from '/@/shared/backend/streaming';

import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { isDesktop } from '/@/renderer/platform/runtime';
import { useOnlineSearchSettings, useSettingsStoreActions } from '/@/renderer/store';
import { MultiSelect } from '/@/shared/components/multi-select/multi-select';
import { Switch } from '/@/shared/components/switch/switch';

const PLATFORM_CODES: StreamingPlatform[] = ['wy', 'tx', 'kg', 'kw', 'mg', 'bili'];

export const OnlineSearchSettings = memo(() => {
    const { t } = useTranslation();
    const settings = useOnlineSearchSettings();
    const { setSettings } = useSettingsStoreActions();

    const platformOptions = useMemo(
        () =>
            PLATFORM_CODES.map((code) => ({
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
                    onChange={(e) =>
                        setSettings({
                            onlineSearch: {
                                ...settings,
                                enabled: e.currentTarget.checked,
                            },
                        })
                    }
                />
            ),
            description: t('setting.onlineSearch.enabled_description'),
            title: t('setting.onlineSearch.enabled'),
        },
        {
            control: (
                <MultiSelect
                    aria-label={t('setting.onlineSearch.enabledPlatforms')}
                    clearable
                    data={platformOptions}
                    onChange={(values: string[]) =>
                        setSettings({
                            onlineSearch: {
                                ...settings,
                                platforms: values as StreamingPlatform[],
                            },
                        })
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

    return <SettingsSection options={options} title={t('setting.onlineSearch.sectionTitle')} />;
});
