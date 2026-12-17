import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { useGeneralSettings, useSettingsStoreActions } from '/@/renderer/store/settings.store';
import { MultiSelect } from '/@/shared/components/multi-select/multi-select';
import { Switch } from '/@/shared/components/switch/switch';

type ExternalLinkService = 'lastFM' | 'listenBrainz' | 'musicBrainz' | 'qobuz' | 'spotify';

export const ExternalLinksSettings = memo(() => {
    const { t } = useTranslation();
    const settings = useGeneralSettings();
    const { setSettings } = useSettingsStoreActions();

    const serviceOptions = useMemo(
        () => [
            { label: t('setting.lastfm'), value: 'lastFM' },
            { label: t('setting.listenbrainz'), value: 'listenBrainz' },
            { label: t('setting.musicbrainz'), value: 'musicBrainz' },
            { label: t('setting.qobuz'), value: 'qobuz' },
            { label: t('setting.spotify'), value: 'spotify' },
        ],
        [t],
    );

    const selectedServices: ExternalLinkService[] = [
        ...(settings.lastFM ? ['lastFM' as const] : []),
        ...(settings.listenBrainz ? ['listenBrainz' as const] : []),
        ...(settings.musicBrainz ? ['musicBrainz' as const] : []),
        ...(settings.qobuz ? ['qobuz' as const] : []),
        ...(settings.spotify ? ['spotify' as const] : []),
    ];

    const options: SettingOption[] = [
        {
            control: (
                <Switch
                    defaultChecked={settings.externalLinks}
                    onChange={(e) => {
                        setSettings({
                            general: {
                                ...settings,
                                externalLinks: e.currentTarget.checked,
                            },
                        });
                    }}
                />
            ),
            description: t('setting.externalLinks', {
                context: 'description',
            }),
            title: t('setting.externalLinks'),
        },
        {
            control: (
                <MultiSelect
                    aria-label={t('setting.externalLinkServices')}
                    clearable
                    data={serviceOptions}
                    onChange={(values: string[]) => {
                        const selected = new Set(values);
                        setSettings({
                            general: {
                                ...settings,
                                lastFM: selected.has('lastFM'),
                                listenBrainz: selected.has('listenBrainz'),
                                musicBrainz: selected.has('musicBrainz'),
                                qobuz: selected.has('qobuz'),
                                spotify: selected.has('spotify'),
                            },
                        });
                    }}
                    value={selectedServices}
                    width={300}
                />
            ),
            description: t('setting.externalLinkServices', {
                context: 'description',
            }),
            isHidden: !settings.externalLinks,
            title: t('setting.externalLinkServices'),
        },
        {
            control: (
                <Switch
                    defaultChecked={settings.nativeSpotify}
                    onChange={(e) => {
                        setSettings({
                            general: {
                                ...settings,
                                nativeSpotify: e.currentTarget.checked,
                            },
                        });
                    }}
                />
            ),
            description: t('setting.nativeSpotify', {
                context: 'description',
            }),
            isHidden: !settings.externalLinks || !settings.spotify,
            title: t('setting.nativeSpotify'),
        },
    ];

    return <SettingsSection options={options} title={t('common.externalLinks')} />;
});
