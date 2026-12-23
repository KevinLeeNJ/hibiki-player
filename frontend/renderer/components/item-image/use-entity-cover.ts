import { useState } from 'react';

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
    itemKey: string;
}

interface LibraryCover {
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
export function useEntityCover({ imageId, imageUrl, itemKey, ...options }: CoverOptions) {
    const [failed, setFailed] = useState({ enriched: false, key: itemKey, primary: false });
    const enrichedFailed = failed.key === itemKey && failed.enriched;
    const primaryFailed = failed.key === itemKey && failed.primary;
    const hasPrimaryImage = Boolean(imageId || imageUrl);
    const { enrichedImageUrl, isExternalFirst, shouldDeferPrimary } = useEnrichedEntityImage({
        ...options,
        hasPrimaryError: primaryFailed,
        hasPrimaryImage,
    });
    const external =
        Boolean(enrichedImageUrl && !enrichedFailed) &&
        (isExternalFirst || !hasPrimaryImage || primaryFailed);
    const isLoading = shouldDeferPrimary && !enrichedFailed && !external;
    const onError = () => {
        if (external) setFailed({ enriched: true, key: itemKey, primary: primaryFailed });
        else if (!primaryFailed && hasPrimaryImage)
            setFailed({ enriched: enrichedFailed, key: itemKey, primary: true });
    };
    return {
        id: external || isLoading ? undefined : imageId,
        isLoading,
        onError,
        src: external ? enrichedImageUrl : isLoading ? undefined : imageUrl,
    };
}

export function useLibraryCover(
    item: LibraryCover | undefined,
    itemType: LibraryItem,
    enabled = true,
    priority?: CoverOptions['priority'],
) {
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
        itemKey: String(item?.id ?? item?.name ?? ''),
        itemType,
        name: item?.name,
        priority,
        uploadedImage: Boolean(item?.uploadedImage),
    });
}
