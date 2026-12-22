import { memo, useMemo } from 'react';
import z from 'zod';

import { api } from '/@/renderer/api';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import {
    GeneralSettingsSchema,
    getServerById,
    useAuthStore,
    useCurrentServerId,
    useGeneralSettings,
    useImagePlaceholderPriority,
    useImageRes,
    useSettingsStore,
} from '/@/renderer/store';
import { BaseImage, ImageProps } from '/@/shared/components/image/image';
import { useImageHashUrl } from '/@/shared/hooks/use-image-hash-url';
import { ExplicitStatus, ImageRequest, LibraryItem } from '/@/shared/types/domain-types';
import { buildLocalCoverCacheUrl, type CoverCachePriority } from '/@/shared/utils/cover-cache-url';

const wrapDirectImageRequest = (
    imageUrl: string,
    size: number | undefined,
    allowLocalCache: boolean,
    priority?: CoverCachePriority,
): ImageRequest => {
    const rawRequest: ImageRequest = {
        cacheKey: imageUrl,
        size,
        url: imageUrl,
    };
    if (
        imageUrl.startsWith('data:') ||
        imageUrl.startsWith('blob:') ||
        imageUrl.startsWith('hibiki-cover:') ||
        imageUrl.startsWith('http://hibiki-cover.localhost') ||
        imageUrl.startsWith('https://hibiki-cover.localhost')
    ) {
        return rawRequest;
    }
    return maybeWrapLocalCoverRequest(rawRequest, allowLocalCache, priority) ?? rawRequest;
};

const canUseLocalCoverProtocol = (): boolean => isDesktop() && Boolean(getDesktopBridge());

export const maybeWrapLocalCoverRequest = (
    request: ImageRequest | undefined,
    allowLocalCache: boolean,
    priority?: CoverCachePriority,
): ImageRequest | undefined => {
    if (!request || !allowLocalCache || !canUseLocalCoverProtocol()) {
        return request;
    }

    const hasHeaders = Boolean(request.headers && Object.keys(request.headers).length > 0);
    if (hasHeaders || request.credentials) {
        return request;
    }

    const bridge = getDesktopBridge();
    const wrappedUrl = buildLocalCoverCacheUrl(
        request.url,
        request.cacheKey,
        bridge?.runtimeInfo,
        priority,
    );
    if (wrappedUrl === request.url) {
        return request;
    }

    return {
        ...request,
        url: wrappedUrl,
    };
};

const getUnloaderIcon = (itemType: LibraryItem) => {
    switch (itemType) {
        case LibraryItem.ALBUM:
            return 'emptyAlbumImage';
        case LibraryItem.ALBUM_ARTIST:
            return 'emptyArtistImage';
        case LibraryItem.ARTIST:
            return 'emptyArtistImage';
        case LibraryItem.GENRE:
            return 'emptyGenreImage';
        case LibraryItem.PLAYLIST:
            return 'emptyPlaylistImage';
        case LibraryItem.SONG:
            return 'emptySongImage';
        default:
            return 'emptyImage';
    }
};

const BaseItemImage = (
    props: Omit<ImageProps, 'id' | 'src'> & {
        blurHash?: null | string;
        dominantColor?: null | string;
        explicitStatus?: ExplicitStatus | null;
        id?: null | string;
        itemType: LibraryItem;
        serverId?: null | string;
        size?: number;
        src?: null | string;
        thumbHash?: null | string;
        type?: keyof z.infer<typeof GeneralSettingsSchema>['imageRes'];
    },
) => {
    const { blurHash, dominantColor, explicitStatus, serverId, size, src, thumbHash, ...rest } =
        props;
    const { blurExplicitImages } = useGeneralSettings();
    const imagePlaceholderPriority = useImagePlaceholderPriority();
    const hashUrl = useImageHashUrl(thumbHash, blurHash, dominantColor, imagePlaceholderPriority);

    const coverPriority: CoverCachePriority =
        props.fetchPriority === 'high' ? 'high' : props.fetchPriority === 'low' ? 'low' : 'normal';

    const imageRequest = useItemImageRequest({
        id: props.id,
        imageUrl: src,
        itemType: props.itemType,
        priority: coverPriority,
        serverId: serverId || undefined,
        size,
        type: props.type,
    });
    const imageUrl = imageRequest?.url;

    const isExplicit = blurExplicitImages && explicitStatus === ExplicitStatus.EXPLICIT;

    return (
        <BaseImage
            hashUrl={hashUrl}
            imageRequest={imageRequest}
            isExplicit={isExplicit}
            src={imageUrl}
            unloaderIcon={getUnloaderIcon(props.itemType)}
            {...rest}
            id={props.id || undefined}
        />
    );
};

export const ItemImage = memo(BaseItemImage);

interface UseItemImageUrlProps {
    id?: null | string;
    imageUrl?: null | string;
    itemType: LibraryItem;
    preferLocalCache?: boolean;
    priority?: CoverCachePriority;
    serverId?: string;
    size?: number;
    type?: keyof z.infer<typeof GeneralSettingsSchema>['imageRes'];
    useRemoteUrl?: boolean;
}

export const useItemImageUrl = (args: UseItemImageUrlProps) => {
    const {
        id,
        imageUrl,
        itemType,
        preferLocalCache = true,
        priority,
        size,
        type,
        useRemoteUrl,
    } = args;
    const serverId = useCurrentServerId();

    const imageRes = useImageRes();
    const sizeByType: number | undefined = type ? imageRes[type] : undefined;

    return useMemo(() => {
        if (imageUrl) {
            return wrapDirectImageRequest(
                imageUrl,
                size ?? sizeByType,
                !useRemoteUrl && preferLocalCache,
                priority,
            ).url;
        }

        if (!id) {
            return undefined;
        }

        const targetServerId = args.serverId || serverId;
        let baseUrl: string | undefined;

        if (useRemoteUrl) {
            const server = getServerById(targetServerId);
            baseUrl = server?.remoteUrl || server?.url;
        }

        const request =
            api.controller.getImageRequest({
                apiClientProps: { serverId: targetServerId },
                baseUrl,
                query: { id, itemType, size: size ?? sizeByType },
            }) || undefined;

        const wrapped = maybeWrapLocalCoverRequest(
            request,
            !useRemoteUrl && preferLocalCache,
            priority,
        );
        return wrapped?.url;
    }, [
        args.serverId,
        id,
        imageUrl,
        itemType,
        preferLocalCache,
        priority,
        serverId,
        size,
        sizeByType,
        useRemoteUrl,
    ]);
};

export const useItemImageRequest = (args: UseItemImageUrlProps) => {
    const {
        id,
        imageUrl,
        itemType,
        preferLocalCache = true,
        priority,
        size,
        type,
        useRemoteUrl,
    } = args;
    const serverId = useCurrentServerId();

    const imageRes = useImageRes();
    const sizeByType: number | undefined = type ? imageRes[type] : undefined;

    return useMemo(() => {
        if (imageUrl) {
            return wrapDirectImageRequest(
                imageUrl,
                size ?? sizeByType,
                !useRemoteUrl && preferLocalCache,
                priority,
            );
        }

        if (!id) {
            return undefined;
        }

        const targetServerId = args.serverId || serverId;
        let baseUrl: string | undefined;

        if (useRemoteUrl) {
            const server = getServerById(targetServerId);
            baseUrl = server?.remoteUrl || server?.url;
        }

        const request =
            api.controller.getImageRequest({
                apiClientProps: { serverId: targetServerId },
                baseUrl,
                query: { id, itemType, size: size ?? sizeByType },
            }) || undefined;

        return maybeWrapLocalCoverRequest(request, !useRemoteUrl && preferLocalCache, priority);
    }, [
        args.serverId,
        id,
        imageUrl,
        itemType,
        preferLocalCache,
        priority,
        serverId,
        size,
        sizeByType,
        useRemoteUrl,
    ]);
};

export function getItemImageRequest(args: UseItemImageUrlProps) {
    const {
        id,
        imageUrl,
        itemType,
        preferLocalCache = false,
        priority,
        size,
        type,
        useRemoteUrl,
    } = args;
    const authStore = useAuthStore.getState();
    const currentServerId = authStore.currentServer?.id;
    const serverId = (args.serverId || currentServerId) as string;

    const imageRes = useSettingsStore.getState().general.imageRes;
    const sizeByType: number | undefined = type ? imageRes[type] : undefined;

    if (imageUrl) {
        return wrapDirectImageRequest(
            imageUrl,
            size ?? sizeByType,
            !useRemoteUrl && preferLocalCache,
            priority,
        );
    }

    if (!id) {
        return undefined;
    }

    let baseUrl: string | undefined;

    if (useRemoteUrl) {
        const server = getServerById(serverId);
        baseUrl = server?.remoteUrl || server?.url;
    }

    const request =
        api.controller.getImageRequest({
            apiClientProps: { serverId },
            baseUrl,
            query: { id, itemType, size: size ?? sizeByType },
        }) || undefined;

    return maybeWrapLocalCoverRequest(request, !useRemoteUrl && preferLocalCache, priority);
}

export function getItemImageUrl(args: UseItemImageUrlProps) {
    return getItemImageRequest(args)?.url;
}
