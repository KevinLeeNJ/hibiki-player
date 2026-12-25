import type { StreamingPlatform, UserSourceStatus } from '/@/shared/backend/streaming';

import { memo, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { UserSourceSettings } from './user-source-settings';

import { LinkageNotice } from '/@/renderer/features/settings/components/primitives/linkage-notice';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { openSettingsModal } from '/@/renderer/features/settings/utils/open-settings-modal';
import { ALL_STREAMING_PLATFORMS } from '/@/renderer/features/settings/utils/region-presets';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { useOnlineSearchSettings, useSettingsStoreActions } from '/@/renderer/store';
import { MultiSelect } from '/@/shared/components/multi-select/multi-select';
import { Switch } from '/@/shared/components/switch/switch';

export const OnlineSearchSettings = memo(() => {
    const { t } = useTranslation();
    const settings = useOnlineSearchSettings();
    const { setSettings } = useSettingsStoreActions();
    const api = getDesktopBridge()?.hostBridge?.streaming?.userSources;
    const [userSourceStatus, setUserSourceStatus] = useState<null | UserSourceStatus>(null);

    useEffect(() => {
        if (!isDesktop() || !settings.enabled || !api) {
            setUserSourceStatus(null);
            return;
        }
        let cancelled = false;
        void api
            .status()
            .then((next) => {
                if (!cancelled) setUserSourceStatus(next);
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [api, settings.enabled]);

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
    const uncoveredPlatforms = settings.enabled
        ? settings.platforms.filter(
              (code) =>
                  code !== 'bili' &&
                  !(userSourceStatus?.initialized && userSourceStatus.sources?.[code]?.length),
          )
        : [];
    const uncoveredLabels = uncoveredPlatforms
        .map((code) => t(`setting.onlineSearch.platforms.${code}`))
        .join(', ');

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
                    width={300}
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
    ) : uncoveredPlatforms.length > 0 && api ? (
        <LinkageNotice
            actionLabel={t('linkage.configureUserSource')}
            message={t('linkage.onlineMissingUserSource', { platforms: uncoveredLabels })}
            onAction={() => openSettingsModal({ sectionId: 'online-user-sources', tab: 'online' })}
        />
    ) : undefined;

    return (
        <>
            <SettingsSection
                extra={notice}
                options={options}
                sectionId="online-search"
                title={t('setting.onlineSearch.sectionTitle')}
            />
            {settings.enabled && api && <UserSourceSettings api={api} />}
        </>
    );
});
