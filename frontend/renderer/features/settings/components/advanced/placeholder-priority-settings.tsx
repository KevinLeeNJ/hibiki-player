import type { ImagePlaceholderPriority } from '/@/shared/utils/image-hash';

import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { SettingsSection } from '/@/renderer/features/settings/components/settings-section';
import { useGeneralSettings, useSettingsStoreActions } from '/@/renderer/store/settings.store';
import { Select } from '/@/shared/components/select/select';

export const PlaceholderPrioritySettings = memo(() => {
    const { t } = useTranslation();
    const settings = useGeneralSettings();
    const { setSettings } = useSettingsStoreActions();

    const options = [
        {
            label: t('setting.imagePlaceholderPriority', {
                context: 'optionThumbhash',
            }),
            value: 'thumbhash',
        },
        {
            label: t('setting.imagePlaceholderPriority', {
                context: 'optionBlurhash',
            }),
            value: 'blurhash',
        },
        {
            label: t('setting.imagePlaceholderPriority', {
                context: 'optionDominantColor',
            }),
            value: 'dominantColor',
        },
        {
            label: t('setting.imagePlaceholderPriority', {
                context: 'optionOff',
            }),
            value: 'off',
        },
    ];

    return (
        <SettingsSection
            options={[
                {
                    control: (
                        <Select
                            data={options}
                            defaultValue={settings.imagePlaceholderPriority}
                            onChange={(e) => {
                                if (!e) return;
                                setSettings({
                                    general: {
                                        imagePlaceholderPriority: e as ImagePlaceholderPriority,
                                    },
                                });
                            }}
                        />
                    ),
                    description: t('setting.imagePlaceholderPriority', {
                        context: 'description',
                    }),
                    title: t('setting.imagePlaceholderPriority'),
                },
            ]}
            title={t('setting.imagePlaceholderPriority')}
        />
    );
});
