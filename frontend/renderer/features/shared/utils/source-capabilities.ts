import { isOnlineEntityId } from '/@/renderer/features/artists/api/merge-streaming';
import { isOnlineSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import { hasFeature, replacePathPrefix } from '/@/shared/api/utils';
import { ServerListItem, ServerType, Song } from '/@/shared/types/domain-types';
import { ServerFeature, ServerFeatures } from '/@/shared/types/features-types';

export interface RevealInFileManagerParams {
    isDesktopEnv: boolean;
    item?: null | SourceEntityLike;
    path: null | string | undefined;
    pathReplace?: string;
    pathReplaceWith?: string;
    server?: null | SourceServerLike;
}

export interface ServerItemCapabilityParams {
    item?: null | SourceEntityLike;
    server?: null | SourceServerLike;
}

export interface ServerSettingsCapabilities {
    showPathReplace: boolean;
    showScrobble: boolean;
    showTranscoding: boolean;
}

export interface SourceEntityLike {
    _serverId?: null | string;
    id?: null | string;
}

export interface SourceServerLike {
    features?: ServerFeatures;
    type?: ServerType;
}

export function canDownloadItem({ item, server }: ServerItemCapabilityParams): boolean {
    if (!server || isLocalServer(server) || isOnlineEntity(item)) {
        return false;
    }

    return (
        server.type === ServerType.NAVIDROME ||
        server.type === ServerType.SUBSONIC ||
        server.type === ServerType.JELLYFIN
    );
}

export function canFavoriteItem({ item, server }: ServerItemCapabilityParams): boolean {
    if (!server || isOnlineEntity(item)) {
        return false;
    }

    return (
        server.type === ServerType.LOCAL ||
        server.type === ServerType.NAVIDROME ||
        server.type === ServerType.SUBSONIC ||
        server.type === ServerType.JELLYFIN
    );
}

export function canRateItem({ item, server }: ServerItemCapabilityParams): boolean {
    if (!server || server.type === ServerType.JELLYFIN || isOnlineEntity(item)) {
        return false;
    }

    return (
        server.type === ServerType.LOCAL ||
        server.type === ServerType.NAVIDROME ||
        server.type === ServerType.SUBSONIC
    );
}

export function canRevealInFileManager({
    isDesktopEnv,
    item,
    path,
    pathReplace,
    pathReplaceWith,
    server,
}: RevealInFileManagerParams): boolean {
    if (!isDesktopEnv || !path || isOnlineEntity(item)) {
        return false;
    }

    return isLocalServer(server) || hasEffectivePathMapping(path, pathReplace, pathReplaceWith);
}

export function canShareItem({ item, server }: ServerItemCapabilityParams): boolean {
    if (!server || isLocalServer(server) || server.type === ServerType.JELLYFIN) {
        return false;
    }

    if (isOnlineEntity(item)) {
        return false;
    }

    if (server.type === ServerType.NAVIDROME) {
        return hasFeature(server as ServerListItem, ServerFeature.SHARING_ALBUM_SONG);
    }

    return server.type === ServerType.SUBSONIC;
}

export function getServerSettingsCapabilities(
    server?: null | SourceServerLike,
): ServerSettingsCapabilities {
    const isRemote = Boolean(server) && !isLocalServer(server);

    return {
        showPathReplace: isRemote,
        showScrobble: isRemote,
        showTranscoding: isRemote,
    };
}

export function hasEffectivePathMapping(
    path: null | string | undefined,
    pathReplace?: string,
    pathReplaceWith?: string,
): boolean {
    if (!path || !pathReplace) {
        return false;
    }

    if (!path.startsWith(pathReplace)) {
        return false;
    }

    return replacePathPrefix(path, pathReplace, pathReplaceWith) !== path;
}

export function isLocalServer(server?: null | SourceServerLike): boolean {
    return server?.type === ServerType.LOCAL;
}

export function isOnlineEntity(item?: null | SourceEntityLike): boolean {
    if (!item) {
        return false;
    }

    return (
        isOnlineSong(item as Pick<Song, '_serverId'>) ||
        isOnlineEntityId(item.id) ||
        Boolean(item._serverId?.startsWith('online:'))
    );
}
