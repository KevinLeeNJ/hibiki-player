import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { startScanWatch } from '/@/renderer/features/shared/hooks/use-scan-status';
import { queryClient } from '/@/renderer/lib/react-query';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Paper } from '/@/shared/components/paper/paper';
import { Stack } from '/@/shared/components/stack/stack';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';

const QUICK_SCAN_POLL_MS = 50;
const QUICK_SCAN_MAX_WAIT_MS = 1500;

export const settleLocalLibraryScan = async (libraryId: string): Promise<void> => {
    const localLibrary = getDesktopBridge()?.hostBridge?.localLibrary;
    if (!localLibrary) {
        startScanWatch();
        return;
    }

    const deadline = Date.now() + QUICK_SCAN_MAX_WAIT_MS;
    while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, QUICK_SCAN_POLL_MS));
        try {
            const status = await localLibrary.scanStatus(libraryId);
            if (!status.scanning) {
                await queryClient.invalidateQueries();
                return;
            }
        } catch {
            startScanWatch();
            return;
        }
    }

    startScanWatch();
};

const localSettings = isDesktop() ? (getDesktopBridge()?.localSettings ?? null) : null;

interface LocalFolderPickerProps {
    folders: string[];
    onChange: (folders: string[]) => void;
}

export const LocalFolderPicker = ({ folders, onChange }: LocalFolderPickerProps) => {
    const { t } = useTranslation();
    const [manualPath, setManualPath] = useState('');

    const appendFolder = (raw: string) => {
        const trimmed = raw.trim();
        if (!trimmed) return;
        const exists = folders.some((f) => f.toLowerCase() === trimmed.toLowerCase());
        if (exists) return;
        onChange([...folders, trimmed]);
    };

    const handleBrowse = async () => {
        if (!localSettings?.openFolderSelector) return;
        try {
            const picked = await localSettings.openFolderSelector({
                title: t('form.addServer.browseFolder'),
            });
            if (picked) {
                appendFolder(picked);
            }
        } catch (error) {
            toast.error({
                message: error instanceof Error ? error.message : t('error.genericError'),
            });
        }
    };

    const handleAddManual = () => {
        if (!manualPath.trim()) return;
        appendFolder(manualPath);
        setManualPath('');
    };

    const handleRemove = (index: number) => {
        onChange(folders.filter((_, i) => i !== index));
    };

    return (
        <Stack gap="xs">
            <Text fw={500} size="sm">
                {t('form.addServer.input', { context: 'localFolders' })}
            </Text>
            {folders.length > 0 && (
                <Stack gap={6}>
                    {folders.map((folder, index) => (
                        <Paper key={folder} p="xs" withBorder>
                            <Group justify="space-between" wrap="nowrap">
                                <Group gap="xs" style={{ minWidth: 0 }} wrap="nowrap">
                                    <Icon icon="folder" size="sm" />
                                    <Text size="xs" truncate>
                                        {folder}
                                    </Text>
                                </Group>
                                <ActionIcon
                                    aria-label={t('common.delete')}
                                    icon="remove"
                                    onClick={() => handleRemove(index)}
                                    size="xs"
                                    variant="subtle"
                                />
                            </Group>
                        </Paper>
                    ))}
                </Stack>
            )}
            <Group align="flex-end" gap="xs" wrap="nowrap">
                <TextInput
                    aria-label={t('form.addServer.input', { context: 'localFolders' })}
                    onChange={(e) => setManualPath(e.currentTarget.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddManual();
                        }
                    }}
                    placeholder={t('form.addServer.folderPathPlaceholder')}
                    style={{ flex: 1 }}
                    value={manualPath}
                />
                <Button onClick={handleAddManual} type="button" variant="default">
                    {t('form.addServer.addFolderPath')}
                </Button>
                <Button
                    leftSection={<Icon icon="folder" size="sm" />}
                    onClick={() => void handleBrowse()}
                    type="button"
                    variant="default"
                >
                    {t('form.addServer.browseFolder')}
                </Button>
            </Group>
        </Stack>
    );
};
