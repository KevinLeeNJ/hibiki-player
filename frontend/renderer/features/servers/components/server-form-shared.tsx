import {
    LocalFolderPicker,
    settleLocalLibraryScan,
} from '/@/renderer/features/servers/components/local-folder-picker';
import { queryClient } from '/@/renderer/lib/react-query';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { normalizeServerUrl } from '/@/renderer/utils/normalize-server-url';
import { Checkbox } from '/@/shared/components/checkbox/checkbox';
import { useForm } from '/@/shared/hooks/use-form';
import {
    AuthenticationResponse,
    ServerListItemWithCredential,
    ServerType,
} from '/@/shared/types/domain-types';

export const serverLocalSettings = isDesktop() ? (getDesktopBridge()?.localSettings ?? null) : null;

export interface ServerFormOptionalFields {
    enableAudiobooks?: boolean;
    legacyAuth: boolean;
    preferInstantMix?: boolean;
    preferRemoteUrl?: boolean;
    remoteUrl?: string;
    savePassword?: boolean;
}

interface ServerTypeOptionFieldsProps {
    disableLegacyAuth?: boolean;
    form: ReturnType<typeof useForm<any>>;
    serverType: ServerType;
    t: (key: string, options?: Record<string, unknown>) => string;
}

export function applyOptionalServerFields(
    target: ServerListItemWithCredential,
    values: ServerFormOptionalFields,
    options?: { clearEmptyRemoteUrl?: boolean; normalizeRemote?: boolean },
): ServerListItemWithCredential {
    if (values.preferInstantMix !== undefined) {
        target.preferInstantMix = values.preferInstantMix;
    }

    if (values.enableAudiobooks !== undefined) {
        target.enableAudiobooks = values.enableAudiobooks;
    }

    if (values.savePassword !== undefined) {
        target.savePassword = values.savePassword;
    }

    const trimmedRemote = values.remoteUrl?.trim();
    if (trimmedRemote) {
        target.remoteUrl = options?.normalizeRemote
            ? normalizeServerUrl(trimmedRemote)
            : trimmedRemote.replace(/\/$/, '');
    } else if (options?.clearEmptyRemoteUrl) {
        target.remoteUrl = undefined;
    }

    if (values.preferRemoteUrl !== undefined) {
        target.preferRemoteUrl = values.preferRemoteUrl;
    }

    return target;
}

export function buildAuthenticatedServerItem({
    authData,
    id,
    name,
    options,
    type,
    url,
    values,
}: {
    authData: AuthenticationResponse;
    id: string;
    name: string;
    options?: { clearEmptyRemoteUrl?: boolean; normalizeRemote?: boolean };
    type: ServerType;
    url: string;
    values: ServerFormOptionalFields;
}): ServerListItemWithCredential {
    const serverItem: ServerListItemWithCredential = {
        credential: authData.credential,
        id,
        isAdmin: authData.isAdmin,
        name,
        type,
        url: normalizeServerUrl(url),
        userId: authData.userId,
        username: authData.username,
    };

    if (authData.ndCredential !== undefined) {
        serverItem.ndCredential = authData.ndCredential;
    }

    return applyOptionalServerFields(serverItem, values, options);
}

export async function registerAndScanLocalServer({
    clearQueries,
    folders,
    id,
    name,
    onRegistered,
}: {
    clearQueries?: boolean;
    folders: string[];
    id: string;
    name: string;
    onRegistered: () => void;
}) {
    const localLibrary = getDesktopBridge()?.hostBridge?.localLibrary;
    if (!localLibrary) {
        throw new Error('localLibraryUnavailable');
    }

    await localLibrary.register({
        folders,
        libraryId: id,
        name,
    });
    await localLibrary.scan(id, false);
    onRegistered();
    if (clearQueries) {
        queryClient.removeQueries();
    }
    await settleLocalLibraryScan(id);
}

export const ServerTypeOptionFields = ({
    disableLegacyAuth,
    form,
    serverType,
    t,
}: ServerTypeOptionFieldsProps) => (
    <>
        {serverLocalSettings && serverType === ServerType.NAVIDROME && (
            <Checkbox
                label={t('form.addServer.input', {
                    context: 'savePassword',
                })}
                {...form.getInputProps('savePassword', {
                    type: 'checkbox',
                })}
            />
        )}
        {serverType === ServerType.SUBSONIC && (
            <Checkbox
                disabled={disableLegacyAuth}
                label={t('form.addServer.input', {
                    context: 'legacyAuthentication',
                })}
                {...form.getInputProps('legacyAuth', { type: 'checkbox' })}
            />
        )}
        {serverType === ServerType.JELLYFIN && (
            <>
                <Checkbox
                    description={t('form.addServer.input', {
                        context: 'preferInstantMixDescription',
                    })}
                    label={t('form.addServer.input', {
                        context: 'preferInstantMix',
                    })}
                    {...form.getInputProps('preferInstantMix', {
                        type: 'checkbox',
                    })}
                />
                <Checkbox
                    description={t('form.addServer.input', {
                        context: 'enableAudiobooksDescription',
                    })}
                    label={t('form.addServer.input', {
                        context: 'enableAudiobooks',
                    })}
                    {...form.getInputProps('enableAudiobooks', {
                        type: 'checkbox',
                    })}
                />
            </>
        )}
    </>
);

export { LocalFolderPicker };
