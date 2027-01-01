import isEqual from 'lodash/isEqual';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { api } from '/@/renderer/api';
import { controller } from '/@/renderer/api/controller';
import { isAuthError, isTransientNetworkError } from '/@/renderer/api/network-error';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { AppRoute } from '/@/renderer/router/routes';
import { getServerById, useAuthStoreActions, useCurrentServerId } from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { toast } from '/@/shared/components/toast/toast';
import { AuthState } from '/@/shared/types/types';

const localSettings = isDesktop() ? (getDesktopBridge()?.localSettings ?? null) : null;
const NETWORK_RETRY_DELAY_MS = 500;
type Server = NonNullable<ReturnType<typeof getServerById>>;
type UpdateServer = ReturnType<typeof useAuthStoreActions>['updateServer'];

class MissingUserIdentityError extends Error {}

async function authenticate(server: Server, signal: AbortSignal, updateServer: UpdateServer) {
    try {
        await verifyUser(server, signal, updateServer);
    } catch (error) {
        if (signal.aborted || !isTransientNetworkError(error)) throw error;
        logger.warn('Retrying authentication after network error', { serverId: server.id });
        await new Promise((resolve) => setTimeout(resolve, NETWORK_RETRY_DELAY_MS));
        if (signal.aborted) return;
        await verifyUser(server, signal, updateServer);
    }
    if (!signal.aborted) await refreshServerInfo(server.id, signal, updateServer);
}

async function refreshServerInfo(
    serverId: string,
    signal: AbortSignal,
    updateServer: UpdateServer,
) {
    try {
        const info = await controller.getServerInfo({ apiClientProps: { serverId } });
        if (signal.aborted || info?.id !== serverId) return;
        const { features, version } = info;
        const current = getServerById(serverId);
        if (current && (version !== current.version || !isEqual(features, current.features))) {
            updateServer(serverId, { features, version });
        }
    } catch (error) {
        logger.warn('Server info fetch failed after auth', {
            error: (error as Error).message,
            serverId,
        });
    }
}

async function verifyUser(server: Server, signal: AbortSignal, updateServer: UpdateServer) {
    const { id, username } = server;
    const userId = server.userId || username;
    if (!userId) throw new MissingUserIdentityError('No user ID or username available');

    try {
        const user = await api.controller.getUserInfo({
            apiClientProps: { serverId: id },
            query: { id: userId, username },
        });
        if (!user) throw new Error('Failed to get user info');
        if (!signal.aborted) updateServer(id, { isAdmin: user.isAdmin });
    } catch (error) {
        if (signal.aborted || !isAuthError(error) || !server.savePassword || !localSettings)
            throw error;
        const password = await localSettings.passwordGet(id);
        if (signal.aborted || !password) throw error;
        const auth = await api.controller.authenticate(
            server.url,
            { legacy: false, password, username },
            server.type,
        );
        if (!auth) throw new Error('Authentication failed: No data returned');
        if (signal.aborted) return;
        updateServer(id, {
            credential: auth.credential,
            isAdmin: auth.isAdmin,
            ...(auth.ndCredential !== undefined && { ndCredential: auth.ndCredential }),
            userId: auth.userId,
            username: auth.username,
        });
    }
}

export const useServerAuthenticated = () => {
    const serverId = useCurrentServerId();
    const [result, setResult] = useState<{ id: string; state: AuthState }>();
    const { setCurrentServer, updateServer } = useAuthStoreActions();
    const navigate = useNavigate();
    const navigateRef = useRef(navigate);
    useEffect(() => {
        navigateRef.current = navigate;
    }, [navigate]);

    useEffect(() => {
        const server = getServerById(serverId);
        if (!server) {
            setResult({ id: serverId, state: AuthState.INVALID });
            return;
        }
        const request = new AbortController();
        const { signal } = request;
        // A late failure from the previous server must never log out the new one.
        setResult(undefined);
        void authenticate(server, signal, updateServer).then(
            () => {
                if (!signal.aborted) setResult({ id: serverId, state: AuthState.VALID });
            },
            (error) => {
                if (signal.aborted) return;
                const message = error?.message || 'Authentication failed';
                logger.error('Server authentication failed', { error: message, serverId });
                setResult({ id: serverId, state: AuthState.INVALID });
                if (!isAuthError(error) && !(error instanceof MissingUserIdentityError)) {
                    navigateRef.current(AppRoute.NO_NETWORK, { replace: true });
                    return;
                }
                if (server.savePassword) localSettings?.passwordRemove(serverId);
                toast.error({ message });
                setCurrentServer(null);
            },
        );
        return () => request.abort();
    }, [serverId, setCurrentServer, updateServer]);

    if (!serverId) return AuthState.INVALID;
    return result?.id === serverId ? result.state : AuthState.LOADING;
};
