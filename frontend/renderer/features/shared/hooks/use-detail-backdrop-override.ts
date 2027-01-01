import { useEffect } from 'react';

import {
    isDefaultPlaceholderImageUrl,
    useAmbientBackdropStore,
} from '/@/renderer/store/ambient-backdrop.store';
import { LibraryItem } from '/@/shared/types/domain-types';

interface UseDetailBackdropOverrideOptions {
    enabled: boolean;
    imageId?: string;
    imageUrl?: string;
    itemType: LibraryItem.ALBUM | LibraryItem.ALBUM_ARTIST;
    serverId?: string;
}

export function useDetailBackdropOverride({
    enabled,
    imageId,
    imageUrl,
    itemType,
    serverId,
}: UseDetailBackdropOverrideOptions) {
    const setDetailOverride = useAmbientBackdropStore((state) => state.setDetailOverride);
    const normalizedImageId =
        imageId && !isDefaultPlaceholderImageUrl(imageId) ? imageId : undefined;
    const normalizedImageUrl =
        imageUrl && !isDefaultPlaceholderImageUrl(imageUrl) ? imageUrl : undefined;

    useEffect(() => {
        if (!enabled || (!normalizedImageId && !normalizedImageUrl)) {
            setDetailOverride(null);
            return () => setDetailOverride(null);
        }
        setDetailOverride({
            imageId: normalizedImageId,
            imageUrl: normalizedImageId ? undefined : normalizedImageUrl,
            itemType,
            serverId,
        });
        return () => setDetailOverride(null);
    }, [enabled, itemType, normalizedImageId, normalizedImageUrl, serverId, setDetailOverride]);
}
