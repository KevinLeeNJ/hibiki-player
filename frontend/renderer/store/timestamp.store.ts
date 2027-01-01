import { useSyncExternalStore } from 'react';
import { subscribeWithSelector } from 'zustand/middleware';
import { createWithEqualityFn } from 'zustand/traditional';

interface TimestampState {
    setTimestamp: (timestamp: number) => void;
    timestamp: number;
}

let hasUserSetTimestamp = false;

export const useTimestampStoreBase = createWithEqualityFn<TimestampState>()(
    subscribeWithSelector((setState, getState) => ({
        setTimestamp: (timestamp: number) => {
            hasUserSetTimestamp = true;
            if (getState().timestamp === timestamp) {
                return;
            }
            setState({ timestamp });
        },
        timestamp: 0,
    })),
);

export function restoreTimestamp(timestamp: number) {
    if (!hasUserSetTimestamp) useTimestampStoreBase.setState({ timestamp });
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
