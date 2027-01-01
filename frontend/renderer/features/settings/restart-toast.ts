import { t } from 'i18next';

import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { toast } from '/@/shared/components/toast/toast';

const ipc = isDesktop() ? (getDesktopBridge()?.ipc ?? null) : null;

export const openRestartRequiredToast = (message?: string) => {
    return toast.warn({
        autoClose: false,
        id: 'restart-toast',
        message: message || t('common.forceRestartRequired'),
        onClose: () => {
            ipc?.send('app-restart');
        },
        title: t('common.restartRequired'),
    });
};
