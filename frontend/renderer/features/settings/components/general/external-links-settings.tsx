import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { settingOptions } from '../setting-option';
import { SettingsSection } from '../settings-section';

import {
    EXTERNAL_LINK_SERVICES,
    externalLinkFlags,
} from '/@/renderer/features/settings/utils/region-presets';
import { useGeneralSettings, useSettingsStoreActions } from '/@/renderer/store/settings.store';
import { MultiSelect } from '/@/shared/components/multi-select/multi-select';
import { Switch } from '/@/shared/components/switch/switch';

export const ExternalLinksSettings = memo(() => {
    const { t } = useTranslation();
    const settings = useGeneralSettings();
    const { setSettings } = useSettingsStoreActions();
    const update = (changes: Partial<typeof settings>) =>
        setSettings({ general: { ...settings, ...changes } });
    const option = settingOptions(t);
    const toggle = (key: 'externalLinks' | 'nativeSpotify', isHidden = false) =>
        option(
            `setting.${key}`,
            <Switch
                defaultChecked={settings[key]}
                onChange={(e) => update({ [key]: e.currentTarget.checked })}
            />,
            { isHidden },
        );
    const serviceOptions = useMemo(
        () =>
            EXTERNAL_LINK_SERVICES.map((value) => ({
                label: t(`setting.${value === 'qqMusic' ? value : value.toLowerCase()}`),
                value,
            })),
        [t],
    );
    const options = [
        toggle('externalLinks'),
        option(
            'setting.externalLinkServices',
            <MultiSelect
                aria-label={t('setting.externalLinkServices')}
                clearable
                data={serviceOptions}
                onChange={(values) => update(externalLinkFlags(values))}
                value={EXTERNAL_LINK_SERVICES.filter((key) => settings[key])}
                width={320}
            />,
            { isHidden: !settings.externalLinks },
        ),
        toggle('nativeSpotify', !settings.externalLinks || !settings.spotify),
    ];
    return <SettingsSection options={options} title={t('common.externalLinks')} />;
});
