import { ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { openRestartRequiredToast } from '/@/renderer/features/settings/restart-toast';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { Group } from '/@/shared/components/group/group';
import { Switch } from '/@/shared/components/switch/switch';
import { useLocalStorage } from '/@/shared/hooks/use-local-storage';

const localSettings = isDesktop() ? (getDesktopBridge()?.localSettings ?? null) : null;

export function IgnoreCorsSslSwitches() {
    const { t } = useTranslation();

    const [ignoreCORS, setIgnoreCORS] = useLocalStorage({
        defaultValue: 'false',
        key: 'ignore_cors',
    });
    const [ignoreSSL, setIgnoreSSL] = useLocalStorage({
        defaultValue: 'false',
        key: 'ignore_ssl',
    });

    const isTauri = getDesktopBridge()?.runtimeInfo.host === 'tauri';

    const handleUpdateIgnoreCORS = (e: ChangeEvent<HTMLInputElement>) => {
        setIgnoreCORS(String(e.currentTarget.checked));
        localSettings?.set('ignore_cors', e.currentTarget.checked);
        if (!isTauri) {
            openRestartRequiredToast();
        }
    };

    const handleUpdateIgnoreSSL = (e: ChangeEvent<HTMLInputElement>) => {
        setIgnoreSSL(String(e.currentTarget.checked));
        localSettings?.set('ignore_ssl', e.currentTarget.checked);
        if (!isTauri) {
            openRestartRequiredToast();
        }
    };

    if (!isDesktop()) {
        return null;
    }

    return (
        <>
            <Group>
                <Switch
                    checked={ignoreCORS === 'true'}
                    label={t('form.addServer.ignoreCors')}
                    onChange={handleUpdateIgnoreCORS}
                />
            </Group>
            <Group>
                <Switch
                    checked={ignoreSSL === 'true'}
                    label={t('form.addServer.ignoreSsl')}
                    onChange={handleUpdateIgnoreSSL}
                />
            </Group>
        </>
    );
}
