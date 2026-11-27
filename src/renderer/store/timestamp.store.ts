import { get, set } from 'idb-keyval';
import { useEffect, useState } from 'react';
import { subscribeWithSelector } from 'zustand/middleware';
import { createWithEqualityFn } from 'zustand/traditional';

const PLAYER_TIMESTAMP_POLL_INTERVAL_MS = 500;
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

const timestampSubscribers = new Set<() => void>();
let sharedPollInterval: null | ReturnType<typeof setInterval> = null;
let lastNotifiedTimestamp = 0;

function ensureSharedTimestampTicker(): () => void {
    if (sharedPollInterval === null) {
        lastNotifiedTimestamp = useTimestampStoreBase.getState().timestamp;
        sharedPollInterval = setInterval(() => {
            const next = useTimestampStoreBase.getState().timestamp;
            if (next !== lastNotifiedTimestamp) {
                lastNotifiedTimestamp = next;
                timestampSubscribers.forEach((listener) => listener());
            }
        }, PLAYER_TIMESTAMP_POLL_INTERVAL_MS);
    }

    return () => {
        if (timestampSubscribers.size === 0 && sharedPollInterval !== null) {
            clearInterval(sharedPollInterval);
            sharedPollInterval = null;
        }
    };
}

export const usePlayerTimestamp = () => {
    const [timestamp, setLocalTimestamp] = useState(
        () => useTimestampStoreBase.getState().timestamp,
    );

    useEffect(() => {
        const syncTimestamp = () => {
            const nextTimestamp = useTimestampStoreBase.getState().timestamp;
            setLocalTimestamp((prevTimestamp) =>
                prevTimestamp !== nextTimestamp ? nextTimestamp : prevTimestamp,
            );
        };

        syncTimestamp();
        timestampSubscribers.add(syncTimestamp);
        const stopTicker = ensureSharedTimestampTicker();

        return () => {
            timestampSubscribers.delete(syncTimestamp);
            stopTicker();
        };
    }, []);

    return timestamp;
};

export const setTimestamp = (timestamp: number) => {
    useTimestampStoreBase.getState().setTimestamp(timestamp);
};
