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
    fallback: null | { imageId: string; serverId: string };
    setDetailOverride: (override: AmbientBackdropOverride | null) => void;
    setFallback: (imageId: null | string, serverId: string) => void;
}

export const useAmbientBackdropStore = create<AmbientBackdropState>((set) => ({
    detailOverride: null,
    fallback: null,
    setDetailOverride: (detailOverride) => set({ detailOverride }),
    setFallback: (imageId, serverId) => set({ fallback: imageId ? { imageId, serverId } : null }),
}));
