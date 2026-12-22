import merge from 'lodash/merge';
import { persist } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import { createWithEqualityFn } from 'zustand/traditional';

import { Played, RandomSongListQuery } from '/@/shared/types/domain-types';

export const DEFAULT_SHUFFLE_ALL_SONG_LIMIT = 100;
export const MAX_SHUFFLE_ALL_SONG_LIMIT = 500;

export interface ShuffleAllSlice extends RandomSongListQuery {
    actions: {
        setStore: (data: Partial<ShuffleAllSlice>) => void;
    };
    enableMaxYear: boolean;
    enableMinYear: boolean;
    playbackKind: 'albums' | 'songs';
}

export const useShuffleAllStore = createWithEqualityFn<ShuffleAllSlice>()(
    persist(
        immer((set, get) => ({
            actions: {
                setStore: (data) => {
                    set({ ...get(), ...data });
                },
            },
            enableMaxYear: false,
            enableMinYear: false,
            genre: undefined,
            limit: DEFAULT_SHUFFLE_ALL_SONG_LIMIT,
            maxYear: 2020,
            minYear: 2000,
            musicFolder: '',
            playbackKind: 'songs',
            played: Played.All,
        })),
        {
            merge: (persistedState, currentState) => merge(currentState, persistedState),
            migrate: (persisted, version: number) => {
                if (!persisted) {
                    return persisted;
                }

                // v3: genre changed from a server-specific string to { id, name }
                if (version < 3 && typeof (persisted as ShuffleAllSlice).genre === 'string') {
                    (persisted as ShuffleAllSlice).genre = undefined;
                }

                return persisted;
            },
            name: 'store_shuffle_all',
            version: 3,
        },
    ),
);

export const useShuffleAllStoreActions = () => useShuffleAllStore((state) => state.actions);

export const getShuffleAllSongLimit = (): number => {
    const raw = useShuffleAllStore.getState().limit;
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 1) {
        return DEFAULT_SHUFFLE_ALL_SONG_LIMIT;
    }

    return Math.min(MAX_SHUFFLE_ALL_SONG_LIMIT, Math.floor(raw));
};
