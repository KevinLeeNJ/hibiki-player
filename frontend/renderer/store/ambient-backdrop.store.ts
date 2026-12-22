import { create } from 'zustand';

import { LibraryItem } from '/@/shared/types/domain-types';

export interface AmbientBackdropOverride {
    imageId?: string;
    imageUrl?: string;
    itemType: LibraryItem;
    serverId?: string;
}

const DEFAULT_PLACEHOLDER_PATTERNS = [
    '2a96cbd8b46e442fc41c2b86b821562f',
    'artist-placeholder',
    'default-artist',
    'default_artist',
    'no-image',
    'no_image',
];

export const isDefaultPlaceholderImageUrl = (url?: null | string): boolean => {
    if (!url) return true;
    const normalized = url.trim().toLowerCase();
    if (!normalized) return true;
    return DEFAULT_PLACEHOLDER_PATTERNS.some((pattern) => normalized.includes(pattern));
};

interface AmbientBackdropState {
    detailOverride: AmbientBackdropOverride | null;
    fallbackImageId: null | string;
    setDetailOverride: (override: AmbientBackdropOverride | null) => void;
    setFallbackImageId: (imageId: null | string) => void;
}

export const useAmbientBackdropStore = create<AmbientBackdropState>((set) => ({
    detailOverride: null,
    fallbackImageId: null,
    setDetailOverride: (detailOverride) => set({ detailOverride }),
    setFallbackImageId: (imageId) => set({ fallbackImageId: imageId }),
}));
