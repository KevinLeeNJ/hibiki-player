import { create } from 'zustand';

const MAX_SCROLL_OFFSETS = 50;

type ScrollState = {
    getOffset: (key: string) => number | undefined;
    offsets: Record<string, number>;
    setOffset: (key: string, offset: number) => void;
};

export const useScrollStore = create<ScrollState>((set, get) => ({
    getOffset: (key) => get().offsets[key],
    offsets: {},
    setOffset: (key, offset) =>
        set((s) => {
            const next = { ...s.offsets };
            if (key in next) {
                delete next[key];
            }
            next[key] = offset;
            const keys = Object.keys(next);
            while (keys.length > MAX_SCROLL_OFFSETS) {
                const oldest = keys.shift();
                if (oldest) {
                    delete next[oldest];
                }
            }
            return { offsets: next };
        }),
}));
