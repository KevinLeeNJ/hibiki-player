import { closeAllModals } from '@mantine/modals';
import { nanoid } from 'nanoid/non-secure';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '/@/renderer/api';
import {
    isLegacyAuth,
    isServerLock,
} from '/@/renderer/features/action-required/utils/window-properties';
import { IgnoreCorsSslSwitches } from '/@/renderer/features/servers/components/ignore-cors-ssl-switches';
import { JellyfinQuickConnectButton } from '/@/renderer/features/servers/components/jellyfin-quick-connect-button';
import {
    JellyfinSignInMethod,
    JellyfinSignInMethodPicker,
} from '/@/renderer/features/servers/components/jellyfin-sign-in-method-picker';
import {
    applyOptionalServerFields,
    buildAuthenticatedServerItem,
    LocalFolderPicker,
    registerAndScanLocalServer,
    serverLocalSettings,
    ServerTypeOptionFields,
} from '/@/renderer/features/servers/components/server-form-shared';
import { SERVER_TYPES, ServerIcon } from '/@/renderer/features/servers/components/server-icon';
import { useJellyfinQuickConnect } from '/@/renderer/features/servers/hooks/use-jellyfin-quick-connect';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { useAuthStoreActions, useServerList } from '/@/renderer/store';
import { normalizeServerUrl } from '/@/renderer/utils/normalize-server-url';
import { Checkbox } from '/@/shared/components/checkbox/checkbox';
import { Divider } from '/@/shared/components/divider/divider';
import { Group } from '/@/shared/components/group/group';
import { ModalButton } from '/@/shared/components/modal/model-shared';
import { Paper } from '/@/shared/components/paper/paper';
import { PasswordInput } from '/@/shared/components/password-input/password-input';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Stack } from '/@/shared/components/stack/stack';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { useFocusTrap } from '/@/shared/hooks/use-focus-trap';
import { useForm } from '/@/shared/hooks/use-form';
import { AuthenticationResponse, ServerListItemWithCredential } from '/@/shared/types/domain-types';
import { DiscoveredServerItem, ServerType, toServerType } from '/@/shared/types/types';

const autodiscover = isDesktop() ? (getDesktopBridge()?.autodiscover ?? null) : null;
const localSettings = serverLocalSettings;

interface AddServerFormProps {
    onCancel: (() => void) | null;
    onSuccess?: () => void;
    trapFocus?: boolean;
}

function useAutodiscovery() {
    const [servers, setServers] = useState<DiscoveredServerItem[]>([]);

    useEffect(() => {
        setServers([]);

        autodiscover?.discover((newServer) => {
            setServers((tail) => [...tail, newServer]);
        });
    }, []);

    return { servers };
}

const ALL_SERVERS = Object.values(ServerType)
    .filter((type) => type !== ServerType.LOCAL || isDesktop())
    .map((type) => ({
        label: (
            <Stack align="center" justify="center">
                <ServerIcon size={50} type={type} />
                <Text>{SERVER_TYPES[type].name}</Text>
            </Stack>
        ),
        value: type,
    }));

export const AddServerForm = ({ onCancel, onSuccess, trapFocus = true }: AddServerFormProps) => {
    const { t } = useTranslation();
    const focusTrapRef = useFocusTrap(trapFocus);
    const [isLoading, setIsLoading] = useState(false);
    const { addServer, setCurrentServer } = useAuthStoreActions();
    const serverList = useServerList();
    const { servers: discovered } = useAutodiscovery();

    const serverLock = isServerLock();

    const form = useForm({
        initialValues: {
            enableAudiobooks: undefined,
            legacyAuth: isLegacyAuth(),
            name:
                (localSettings ? localSettings.env.SERVER_NAME : window.SERVER_NAME) || 'My Server',
            password: '',
            preferInstantMix: undefined,
            preferRemoteUrl: false,
            remoteUrl: '',
            savePassword: undefined,
            type:
                (localSettings
                    ? localSettings.env.SERVER_TYPE
                    : toServerType(window.SERVER_TYPE)) ?? ServerType.NAVIDROME,
            url: (localSettings ? localSettings.env.SERVER_URL : window.SERVER_URL) ?? 'https://',
            username: '',
        },
    });

    const [signInMethod, setSignInMethod] = useState<JellyfinSignInMethod>('password');
    const [localFolders, setLocalFolders] = useState<string[]>([]);
    const isLocal = form.values.type === ServerType.LOCAL;
    const showQuickConnect =
        form.values.type === ServerType.JELLYFIN && signInMethod === 'quickConnect';

    const isSubmitDisabled = isLocal
        ? !form.values.name || localFolders.length === 0
        : !form.values.name || !form.values.url || (!showQuickConnect && !form.values.username);

    const {
        code: quickConnectCode,
        isLoading: isQuickConnectLoading,
        start: startQuickConnect,
        stop: stopQuickConnect,
    } = useJellyfinQuickConnect({
        onAuthenticated: (data) => {
            const serverItem = applyOptionalServerFields(
                {
                    credential: data.credential,
                    id: nanoid(),
                    isAdmin: data.isAdmin,
                    name: form.values.name,
                    type: ServerType.JELLYFIN,
                    url: normalizeServerUrl(form.values.url),
                    userId: data.userId,
                    username: data.username,
                },
                form.values,
            );

            addServer(serverItem);
            setCurrentServer(serverItem);
            onSuccess?.();
            closeAllModals();
            toast.success({ message: t('form.addServer.success') });
        },
    });

    useEffect(() => {
        if (!showQuickConnect) stopQuickConnect();
    }, [showQuickConnect, stopQuickConnect]);

    const fillServerDetails = (server: DiscoveredServerItem) => {
        form.setValues({ ...server });
    };

    const handleSubmit = form.onSubmit(async (values) => {
        if (serverLock && Object.keys(serverList).length >= 1) {
            toast.error({
                message: t('error.serverLockSingleServer'),
            });
            return;
        }

        if (values.type === ServerType.LOCAL) {
            if (!getDesktopBridge()?.hostBridge?.localLibrary) {
                return toast.error({ message: t('error.invalidServer') });
            }
            if (localFolders.length === 0) {
                return toast.error({
                    message: t('form.addServer.error', { context: 'localFoldersRequired' }),
                });
            }
            try {
                setIsLoading(true);
                const id = nanoid();
                const serverItem: ServerListItemWithCredential = {
                    credential: 'local',
                    id,
                    isAdmin: true,
                    localFolders,
                    name: values.name,
                    type: ServerType.LOCAL,
                    url: `local://${id}`,
                    userId: 'local',
                    username: 'local',
                };
                await registerAndScanLocalServer({
                    folders: localFolders,
                    id,
                    name: values.name,
                    onRegistered: () => {
                        addServer(serverItem);
                        setCurrentServer(serverItem);
                    },
                });
                onSuccess?.();
                closeAllModals();
                toast.success({ message: t('form.addServer.success') });
            } catch (err: any) {
                toast.error({ message: err?.message });
            } finally {
                setIsLoading(false);
            }
            return;
        }

        const authFunction = api.controller.authenticate;

        if (!authFunction) {
            return toast.error({
                message: t('error.invalidServer'),
            });
        }

        try {
            setIsLoading(true);
            const data: AuthenticationResponse | undefined = await authFunction(
                values.url,
                {
                    legacy: values.legacyAuth,
                    password: values.password,
                    username: values.username,
                },
                values.type as ServerType,
            );

            if (!data) {
                return toast.error({
                    message: t('error.authenticationFailed'),
                });
            }

            const serverItem = buildAuthenticatedServerItem({
                authData: data,
                id: nanoid(),
                name: values.name,
                type: values.type as ServerType,
                url: values.url,
                values,
            });

            addServer(serverItem);
            setCurrentServer(serverItem);
            onSuccess?.();
            closeAllModals();

            toast.success({
                message: t('form.addServer.success'),
            });

            if (localSettings && values.savePassword) {
                const saved = await localSettings.passwordSet(values.password, serverItem.id);
                if (!saved) {
                    toast.error({
                        message: t('form.addServer.error', {
                            context: 'savePassword',
                        }),
                    });
                }
            }
        } catch (err: any) {
            setIsLoading(false);
            return toast.error({ message: err?.message || String(err) });
        }

        return setIsLoading(false);
    });

    return (
        <>
            <Stack>
                {discovered.map((server) => (
                    <Paper key={server.url} p="10px">
                        <Group>
                            <ServerIcon size={32} type={server.type} />
                            <div
                                onClick={() => fillServerDetails(server)}
                                style={{ cursor: 'pointer' }}
                            >
                                <Text fw={700}>{server.name}</Text>
                                <Text>
                                    {SERVER_TYPES[server.type].name} server at {server.url}
                                </Text>
                            </div>
                        </Group>
                    </Paper>
                ))}
            </Stack>
            <form onSubmit={handleSubmit}>
                <Stack m={5} ref={focusTrapRef}>
                    <SegmentedControl
                        data={ALL_SERVERS}
                        disabled={serverLock}
                        onChange={(value) => {
                            form.setFieldValue('type', value);
                            if (value !== ServerType.JELLYFIN) stopQuickConnect();
                        }}
                        value={form.values.type}
                        withItemsBorders={false}
                    />
                    <Group grow>
                        <TextInput
                            data-autofocus
                            disabled={serverLock}
                            label={t('form.addServer.input', {
                                context: 'name',
                            })}
                            required
                            {...form.getInputProps('name')}
                        />
                        {!isLocal && (
                            <TextInput
                                disabled={serverLock}
                                label={t('form.addServer.input', {
                                    context: 'url',
                                })}
                                required
                                {...form.getInputProps('url')}
                            />
                        )}
                    </Group>
                    {isLocal && (
                        <LocalFolderPicker folders={localFolders} onChange={setLocalFolders} />
                    )}
                    {!isLocal && (
                        <>
                            <TextInput
                                description={t('form.addServer.input', {
                                    context: 'remoteUrlDescription',
                                })}
                                disabled={serverLock}
                                label={t('form.addServer.input', {
                                    context: 'remoteUrl',
                                })}
                                placeholder={t('form.addServer.input', {
                                    context: 'remoteUrlPlaceholder',
                                })}
                                {...form.getInputProps('remoteUrl')}
                            />
                            {form.values.remoteUrl && (
                                <Checkbox
                                    label={t('form.addServer.input', {
                                        context: 'preferRemoteUrl',
                                    })}
                                    {...form.getInputProps('preferRemoteUrl', {
                                        type: 'checkbox',
                                    })}
                                />
                            )}
                            {isDesktop() && (
                                <>
                                    <Divider />
                                    <IgnoreCorsSslSwitches />
                                    <Divider />
                                </>
                            )}
                        </>
                    )}
                    {form.values.type === ServerType.JELLYFIN && (
                        <JellyfinSignInMethodPicker
                            onChange={(method) => {
                                setSignInMethod(method);
                                if (method !== 'quickConnect') stopQuickConnect();
                            }}
                            value={signInMethod}
                        />
                    )}
                    {!isLocal && !showQuickConnect && (
                        <>
                            <TextInput
                                label={t('form.addServer.input', {
                                    context: 'username',
                                })}
                                required
                                {...form.getInputProps('username')}
                            />
                            <PasswordInput
                                description={
                                    form.values.type === ServerType.NAVIDROME &&
                                    t('form.addServer.input', { context: 'passwordNoSSO' })
                                }
                                label={t('form.addServer.input', {
                                    context: 'password',
                                })}
                                {...form.getInputProps('password')}
                            />
                        </>
                    )}
                    <ServerTypeOptionFields
                        disableLegacyAuth={serverLock}
                        form={form}
                        serverType={form.values.type as ServerType}
                        t={t}
                    />
                    {showQuickConnect && (
                        <JellyfinQuickConnectButton
                            code={quickConnectCode}
                            disabled={!form.values.name || !form.values.url}
                            isLoading={isQuickConnectLoading}
                            onStart={() => startQuickConnect(form.values.url)}
                            onStop={stopQuickConnect}
                            url={form.values.url}
                        />
                    )}
                    <Group grow justify="flex-end">
                        {onCancel && (
                            <ModalButton onClick={onCancel}>{t('common.cancel')}</ModalButton>
                        )}
                        {!showQuickConnect && (
                            <ModalButton
                                disabled={isSubmitDisabled}
                                loading={isLoading}
                                type="submit"
                                variant="filled"
                            >
                                {t('common.add')}
                            </ModalButton>
                        )}
                    </Group>
                </Stack>
            </form>
        </>
    );
};
