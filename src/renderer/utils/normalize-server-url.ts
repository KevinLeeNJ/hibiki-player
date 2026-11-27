import { ServerListItem } from '/@/shared/types/domain-types';

type ServerUrlSource = Partial<Pick<ServerListItem, 'preferRemoteUrl' | 'remoteUrl' | 'url'>>;

export const normalizeServerUrl = (url: string) => {
    return url.trim().replace(/\/+$/, '');
};

export const getServerUrl = (
    server: null | ServerUrlSource | undefined,
    forceRemoteUrl?: boolean,
): string | undefined => {
    if (!server) {
        return undefined;
    }

    const rawUrl =
        !forceRemoteUrl && !server.preferRemoteUrl ? server.url : server.remoteUrl || server.url;

    return rawUrl ? normalizeServerUrl(rawUrl) : undefined;
};
