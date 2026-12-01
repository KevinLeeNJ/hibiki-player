import { get, set } from 'idb-keyval';
import { useSyncExternalStore } from 'react';
import { subscribeWithSelector } from 'zustand/middleware';
import { createWithEqualityFn } from 'zustand/traditional';

const TIMESTAMP_PERSIST_KEY = 'player-timestamp';
const TIMESTAMP_PERSIST_THROTTLE_MS = 5000;

interface TimestampState {
    setTimestamp: (timestamp: number) => void;
    timestamp: number;
}

let persistTimer: null | ReturnType<typeof setTimeout> = null;
let lastPersistedTimestamp: null | number = null;
let hasHydratedTimestamp = false;
let hasUserSetTimestamp = false;

export const flushTimestampPersistence = (): void => {
    if (persistTimer !== null) {
        clearTimeout(persistTimer);
        persistTimer = null;
    }
    const current = useTimestampStoreBase.getState().timestamp;
    if (lastPersistedTimestamp === current) {
        return;
    }
    lastPersistedTimestamp = current;
    if (typeof indexedDB !== 'undefined') {
        void set(TIMESTAMP_PERSIST_KEY, current).catch(() => {});
    }
};

function scheduleTimestampPersistence(): void {
    if (persistTimer !== null || typeof indexedDB === 'undefined') {
        return;
    }
    persistTimer = setTimeout(() => {
        persistTimer = null;
        flushTimestampPersistence();
    }, TIMESTAMP_PERSIST_THROTTLE_MS);
}

export const useTimestampStoreBase = createWithEqualityFn<TimestampState>()(
    subscribeWithSelector((setState, getState) => ({
        setTimestamp: (timestamp: number) => {
            hasUserSetTimestamp = true;
            if (getState().timestamp === timestamp) {
                return;
            }
            setState({ timestamp });
            scheduleTimestampPersistence();
        },
        timestamp: 0,
    })),
);

if (typeof window !== 'undefined') {
    if (!hasHydratedTimestamp) {
        hasHydratedTimestamp = true;
        if (typeof indexedDB !== 'undefined') {
            void get<number>(TIMESTAMP_PERSIST_KEY)
                .then((saved) => {
                    if (
                        typeof saved === 'number' &&
                        Number.isFinite(saved) &&
                        !hasUserSetTimestamp
                    ) {
                        lastPersistedTimestamp = saved;
                        useTimestampStoreBase.setState({ timestamp: saved });
                    }
                })
                .catch(() => {});
        }
    }
    window.addEventListener('pagehide', flushTimestampPersistence);
    window.addEventListener('beforeunload', flushTimestampPersistence);
}

export const subscribePlayerProgress = (
    onChange: (properties: { timestamp: number }, prev: { timestamp: number }) => void,
) => {
    return useTimestampStoreBase.subscribe(
        (state) => state.timestamp,
        (timestamp, prevTimestamp) => {
            onChange({ timestamp }, { timestamp: prevTimestamp });
        },
        {
            equalityFn: (a, b) => {
                return a === b;
            },
        },
    );
};

export const usePlayerProgress = () => {
    return useTimestampStoreBase((state) => state.timestamp);
};

const subscribeTimestampStore = (listener: () => void): (() => void) =>
    useTimestampStoreBase.subscribe(listener);

const getFlooredTimestampSnapshot = (): number =>
    Math.floor(useTimestampStoreBase.getState().timestamp);

export const usePlayerTimestamp = (): number => {
    return useSyncExternalStore(subscribeTimestampStore, getFlooredTimestampSnapshot, () => 0);
};

export const setTimestamp = (timestamp: number) => {
    useTimestampStoreBase.getState().setTimestamp(timestamp);
};
