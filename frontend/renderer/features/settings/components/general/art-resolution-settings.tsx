import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { useGeneralSettings, useSettingsStoreActions } from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { Table } from '/@/shared/components/table/table';
import { Text } from '/@/shared/components/text/text';

const options = [
    {
        labelKey: 'setting.imageResolution_optionTable',
        value: 'table',
    },
    {
        labelKey: 'setting.imageResolution_optionItemCard',
        value: 'itemCard',
    },
    {
        labelKey: 'setting.imageResolution_optionSidebar',
        value: 'sidebar',
    },
    {
        labelKey: 'setting.imageResolution_optionHeader',
        value: 'header',
    },
    {
        labelKey: 'setting.imageResolution_optionFullScreenPlayer',
        value: 'fullScreenPlayer',
    },
] as const;

export const ImageResolutionSettings = memo(() => {
    const { t } = useTranslation();
    const { setSettings } = useSettingsStoreActions();
    const settings = useGeneralSettings();

    const [open, setOpen] = useState(false);

    const descriptionText = t('setting.imageResolution', {
        context: 'description',
    });

    const titleText = t('setting.imageResolution');

    const sectionOptions: SettingOption[] = [
        {
            control: (
                <Button onClick={() => setOpen(!open)} size="compact-md" variant="default">
                    {t(open ? 'common.close' : 'common.edit')}
                </Button>
            ),
            description: descriptionText,
            title: titleText,
        },
    ];

    return (
        <SettingsSection
            extra={
                open ? (
                    <Table withRowBorders={false}>
                        <Table.Tbody>
                            {options.map((option) => (
                                <Table.Tr key={option.value}>
                                    <Table.Th key={option.value} pl={0}>
                                        <Text>{t(option.labelKey)}</Text>
                                    </Table.Th>
                                    <Table.Td align="right" key={option.value} pr={0}>
                                        <NumberInput
                                            max={2000}
                                            min={0}
                                            onChange={(e) => {
                                                if (typeof e !== 'number') return;

                                                setSettings({
                                                    general: {
                                                        ...settings,
                                                        imageRes: {
                                                            ...settings.imageRes,
                                                            [option.value]: e,
                                                        },
                                                    },
                                                });
                                            }}
                                            rightSection={
                                                <Text isMuted isNoSelect pr="lg" size="sm">
                                                    px
                                                </Text>
                                            }
                                            value={settings.imageRes[option.value]}
                                            width={120}
                                        />
                                    </Table.Td>
                                </Table.Tr>
                            ))}
                        </Table.Tbody>
                    </Table>
                ) : undefined
            }
            options={sectionOptions}
            title={titleText}
        />
    );
});
