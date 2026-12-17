import { closeModal, openModal } from '@mantine/modals';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { selectAudioDestination } from './audio-settings';

import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { useSettingsStore } from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Select } from '/@/shared/components/select/select';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

const MODAL_ID = 'exclusive-device-select';
const SWITCH_DEFAULT_MODAL_ID = 'exclusive-switch-default-confirm';

interface DeviceOption {
    label: string;
    value: string;
}

export function openExclusiveDeviceModal(title: string): void {
    openModal({
        children: <ExclusiveDeviceModalBody />,
        modalId: MODAL_ID,
        title,
    });
}

export function openSwitchToDefaultConfirmModal(title: string, onConfirm: () => void): void {
    openModal({
        children: <SwitchToDefaultModalBody onConfirm={onConfirm} />,
        modalId: SWITCH_DEFAULT_MODAL_ID,
        title,
    });
}

function ExclusiveDeviceModalBody() {
    const { t } = useTranslation();
    const [devices, setDevices] = useState<DeviceOption[]>([]);
    const [selected, setSelected] = useState<null | string>(null);

    useEffect(() => {
        let cancelled = false;
        const load = async () => {
            try {
                const { devices: list } =
                    await getDesktopBridge()!.hostBridge.backend.listOutputDevices();
                if (cancelled) {
                    return;
                }
                const options = list.map((device) => ({ label: device.name, value: device.id }));
                setDevices(options);
                const preferred = list.find((device) => device.isDefault)?.id ?? options[0]?.value;
                setSelected(preferred ?? null);
            } catch {
                if (!cancelled) {
                    setDevices([]);
                    setSelected(null);
                }
            }
        };
        void load();
        return () => {
            cancelled = true;
        };
    }, []);

    const handleConfirm = () => {
        if (!selected) {
            return;
        }
        selectAudioDestination(selected);
        useSettingsStore.getState().actions.setSettings({
            playback: { mpvProperties: { audioExclusiveMode: 'yes' } },
        });
        closeModal(MODAL_ID);
    };

    return (
        <Stack gap="md">
            <Select
                data={devices}
                disabled={devices.length === 0}
                label={t('setting.audioDevice')}
                onChange={setSelected}
                value={selected}
                width="100%"
            />
            <Group justify="flex-end">
                <Button onClick={() => closeModal(MODAL_ID)} variant="subtle">
                    {t('common.cancel')}
                </Button>
                <Button disabled={!selected} onClick={handleConfirm} variant="filled">
                    {t('common.confirm')}
                </Button>
            </Group>
        </Stack>
    );
}

function SwitchToDefaultModalBody({ onConfirm }: { onConfirm: () => void }) {
    const { t } = useTranslation();

    const handleConfirm = () => {
        onConfirm();
        closeModal(SWITCH_DEFAULT_MODAL_ID);
    };

    return (
        <Stack gap="md">
            <Text size="sm">{t('setting.audioExclusiveSwitchDefaultConfirm')}</Text>
            <Group justify="flex-end">
                <Button onClick={() => closeModal(SWITCH_DEFAULT_MODAL_ID)} variant="subtle">
                    {t('common.cancel')}
                </Button>
                <Button onClick={handleConfirm} variant="filled">
                    {t('common.confirm')}
                </Button>
            </Group>
        </Stack>
    );
}
