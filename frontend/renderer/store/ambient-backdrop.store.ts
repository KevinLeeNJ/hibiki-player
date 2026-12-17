import { create } from 'zustand';

interface AmbientBackdropState {
    fallbackImageId: null | string;
    setFallbackImageId: (imageId: null | string) => void;
}

export const useAmbientBackdropStore = create<AmbientBackdropState>((set) => ({
    fallbackImageId: null,
    setFallbackImageId: (imageId) => set({ fallbackImageId: imageId }),
}));
