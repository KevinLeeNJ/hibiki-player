import { useItemImageUrl } from './item-image';
import { useEntityCover } from './use-entity-cover';

import { useImagePlaceholderPriority } from '/@/renderer/store';
import { useImageHashUrl } from '/@/shared/hooks/use-image-hash-url';
import { LibraryItem } from '/@/shared/types/domain-types';

interface PreviewItem {
    _serverId?: string;
    albumArtistName?: null | string;
    artistName?: null | string;
    blurHash?: null | string;
    dominantColor?: null | string;
    duration?: null | number;
    imageId?: null | string;
    imageUrl?: null | string;
    thumbHash?: null | string;
    uploadedImage?: boolean;
}

const getItemName = (item: unknown): string => {
    if (item && typeof item === 'object') {
        if ('name' in item && typeof item.name === 'string') {
            return item.name;
        }
        if ('title' in item && typeof item.title === 'string') {
            return item.title;
        }
    }
    return 'Item';
};

export function usePreviewCover(
    firstItem: unknown,
    itemType: LibraryItem = LibraryItem.SONG,
    priority: 'high' | 'normal',
    folderName?: string,
    enabled = true,
) {
    const item = firstItem as PreviewItem | undefined;
    const itemName = folderName || getItemName(firstItem);
    const imageId = item?.imageId ?? undefined;
    const imageUrl = item?.imageUrl ?? undefined;
    const cover = useEntityCover({
        artistName: item?.albumArtistName ?? item?.artistName ?? undefined,
        durationMs: itemType === LibraryItem.SONG ? item?.duration : undefined,
        enabled: enabled && Boolean(firstItem),
        imageId,
        imageUrl,
        itemKey: `${itemType}:${itemName}:${imageId ?? ''}:${imageUrl ?? ''}`,
        itemType,
        name: firstItem ? itemName : undefined,
        priority,
        uploadedImage: Boolean(item?.uploadedImage),
    });
    const url = useItemImageUrl({
        id: cover.id,
        imageUrl: cover.src,
        itemType,
        serverId: item?._serverId,
        type: 'table',
    });
    const hashUrl = useImageHashUrl(
        item?.thumbHash,
        item?.blurHash,
        item?.dominantColor,
        useImagePlaceholderPriority(),
    );
    return { hashUrl, itemName, onError: cover.onError, src: cover.isLoading ? undefined : url };
}
