import i18n from '/@/i18n/i18n';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { useAuthStore } from '/@/renderer/store';
import { toast } from '/@/shared/components/toast/toast';
import { ServerListItem } from '/@/shared/types/types';

const localSettings = isDesktop() ? (getDesktopBridge()?.localSettings ?? null) : null;

const AUTH_FAILURE_TOAST_ID = 'auth-failure';

export const authenticationFailure = (currentServer: null | ServerListItem, message?: string) => {
    const store = useAuthStore.getState();
    const serverId = currentServer?.id ?? store.currentServer?.id;

    toast.error({
        id: AUTH_FAILURE_TOAST_ID,
        message: message ?? (i18n.t('error.sessionExpiredError') as string),
    });

    if (!serverId) {
        return;
    }

    console.error('Authentication token is expired or invalid', { serverId });
    localSettings?.passwordRemove(serverId);

    // logout() clears credentials on the server list entry and sets currentServer to null.
    // If there is no current server, still clear the matching server list entry.
    if (store.currentServer) {
        store.actions.logout();
    } else {
        store.actions.updateServer(serverId, {
            credential: '',
            ndCredential: undefined,
            savePassword: false,
        });
    }
};
