import { openModal } from '@mantine/modals';
import { t } from 'i18next';
import { memo, useCallback } from 'react';

import { buildUserDataFile } from './export-user-data';

import { ExportImportSettingsModal } from '/@/renderer/components/export-import-settings-modal/export-import-settings-modal';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { useSettingsForExport } from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { Button } from '/@/shared/components/button/button';
import { toast } from '/@/shared/components/toast/toast';

const downloadFile = (file: File) => {
    const link = document.createElement('a');
    const url = URL.createObjectURL(file);
    link.href = url;
    link.download = file.name;
    link.click();

    URL.revokeObjectURL(url);
};

export const ExportImportSettings = memo(() => {
    const settingForExport = useSettingsForExport();

    const onExportSettings = useCallback(() => {
        downloadFile(
            new File([JSON.stringify(settingForExport)], 'hibiki-settings.json', {
                type: 'application/json',
            }),
        );
    }, [settingForExport]);

    const onExportUserData = useCallback(async () => {
        try {
            downloadFile(await buildUserDataFile(settingForExport));
        } catch (error) {
            logger.error('User data export failed', { error });
            toast.error({ message: t('setting.exportUserData_failed') });
        }
    }, [settingForExport]);

    const openImportModal = () => {
        openModal({
            children: <ExportImportSettingsModal />,
            size: 'lg',
            title: t('setting.exportImportSettings_importModalTitle'),
        });
    };

    const options: SettingOption[] = [
        {
            control: (
                <>
                    <Button onClick={onExportSettings} size="compact-md" variant="default">
                        {t('setting.exportImportSettings_control_exportText')}
                    </Button>
                    <Button onClick={openImportModal} size="compact-md" variant="default">
                        {t('setting.exportImportSettings_control_importText')}
                    </Button>
                </>
            ),
            description: t('setting.exportImportSettings_control_description'),
            title: t('setting.exportImportSettings_control_title'),
        },
        {
            control: (
                <Button onClick={onExportUserData} size="compact-md" variant="default">
                    {t('setting.exportUserData')}
                </Button>
            ),
            description: t('setting.exportUserData', { context: 'description' }),
            title: t('setting.exportUserData'),
        },
    ];

    return <SettingsSection options={options} title={t('page.setting.exportImport')} />;
});
