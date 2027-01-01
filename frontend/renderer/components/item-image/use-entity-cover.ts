import { useState } from 'react';

import { isOnlineEntityId } from '/@/renderer/features/artists/api/merge-streaming';
import {
    type EnrichedEntityImageOptions,
    useEnrichedEntityImage,
} from '/@/renderer/features/metadata-enrichment/use-metadata-enrichment';
import { LibraryItem } from '/@/shared/types/domain-types';

interface CoverOptions extends Omit<
    EnrichedEntityImageOptions,
    'hasPrimaryError' | 'hasPrimaryImage'
> {
    imageId?: null | string;
    imageUrl?: null | string;
    isOnline?: boolean;
    itemKey: string;
}

interface LibraryCover {
    _serverId?: null | string;
    albumArtistName?: null | string;
    albumArtists?: { name: string }[];
    artistName?: null | string;
    artists?: { name: string }[];
    duration?: null | number;
    id: string;
    imageId?: null | string;
    imageUrl?: null | string;
    name: string;
    uploadedImage?: boolean | string;
}

// The two sources can fail independently while a virtualized cell changes items.
export function useEntityCover({
    imageId,
    imageUrl,
    isOnline = false,
    itemKey,
    ...options
}: CoverOptions) {
    const coverKey = `${itemKey}:${imageId ?? ''}:${imageUrl ?? ''}`;
    const [failed, setFailed] = useState({ enriched: false, key: coverKey, primary: false });
    const enrichedFailed = failed.key === coverKey && failed.enriched;
    const primaryFailed = failed.key === coverKey && failed.primary;
    const hasPrimaryImage = Boolean(imageId || imageUrl);
    const { enrichedImageUrl, isExternalFirst } = useEnrichedEntityImage({
        ...options,
        hasPrimaryError: primaryFailed,
        hasPrimaryImage,
    });
    const effectiveIsExternalFirst = isOnline && hasPrimaryImage ? false : isExternalFirst;
    const external =
        Boolean(enrichedImageUrl && !enrichedFailed) &&
        (effectiveIsExternalFirst || !hasPrimaryImage || primaryFailed);
    const onError = () => {
        if (external) setFailed({ enriched: true, key: coverKey, primary: primaryFailed });
        else if (!primaryFailed && hasPrimaryImage)
            setFailed({ enriched: enrichedFailed, key: coverKey, primary: true });
    };
    return {
        id: external ? undefined : imageId,
        isLoading: false,
        onError,
        src: external ? enrichedImageUrl : imageUrl,
    };
}

export function useLibraryCover(
    item: LibraryCover | undefined,
    itemType: LibraryItem,
    enabled = true,
    priority?: CoverOptions['priority'],
) {
    const isOnline = isOnlineEntityId(item?.id) || Boolean(item?._serverId?.startsWith('online:'));

    return useEntityCover({
        artistName:
            item?.albumArtists?.[0]?.name ||
            item?.artists?.[0]?.name ||
            item?.artistName ||
            item?.albumArtistName,
        durationMs: itemType === LibraryItem.SONG ? item?.duration : undefined,
        enabled,
        imageId: item?.imageId ?? undefined,
        imageUrl: item?.imageUrl ?? undefined,
        isOnline,
        itemKey: String(item?.id ?? item?.name ?? ''),
        itemType,
        name: item?.name,
        priority,
        uploadedImage: Boolean(item?.uploadedImage),
    });
}
