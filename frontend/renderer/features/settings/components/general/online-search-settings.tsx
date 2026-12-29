import type { StreamingPlatform } from '/@/shared/backend/streaming';

import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { LinkageNotice } from '/@/renderer/features/settings/components/primitives/linkage-notice';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { ALL_STREAMING_PLATFORMS } from '/@/renderer/features/settings/utils/region-presets';
import { isDesktop } from '/@/renderer/platform/runtime';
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

    const noPlatformsSelected = settings.enabled && settings.platforms.length === 0;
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
                    disabled={noPlatformsSelected}
                    onChange={(e) => update({ mixIntoLibrary: e.currentTarget.checked })}
                />
            ),
            description: noPlatformsSelected
                ? t('linkage.onlineNeedsPlatform')
                : t('setting.onlineSearch.mixIntoLibrary_description'),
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
                />
            ),
            description: t('setting.onlineSearch.enabledPlatforms_description'),
            isHidden: !settings.enabled,
            title: t('setting.onlineSearch.enabledPlatforms'),
        },
    ];

    const notice = noPlatformsSelected ? (
        <LinkageNotice
            actionLabel={t('linkage.selectAllPlatforms')}
            message={t('linkage.onlineNeedsPlatform')}
            onAction={() => update({ platforms: [...ALL_STREAMING_PLATFORMS] })}
        />
    ) : undefined;

    return (
        <SettingsSection
            extra={notice}
            options={options}
            sectionId="online-search"
            title={t('setting.onlineSearch.sectionTitle')}
        />
    );
});
