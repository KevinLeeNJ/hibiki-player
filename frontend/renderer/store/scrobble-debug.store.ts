import type { StreamingScrobbleResult } from '/@/shared/backend/streaming';

import { createWithEqualityFn } from 'zustand/traditional';

import { PlayerStatus } from '/@/shared/types/types';

export type ScrobbleDebugSnapshot = {
    eligibilityMet: boolean;
    lastListenSampleTimeSec: null | number;
    listenedMs: number;
    playerStatus: PlayerStatus;
    positionSec: number;
    songId?: string;
    songName?: string;
    streamingError?: string;
    streamingResults: StreamingScrobbleResult[];
    streamingSyncing: boolean;
    submitted: boolean;
    targetDurationSec: number;
    targetPercentage: number;
    trackDurationMs: number;
};

const initialSnapshot: ScrobbleDebugSnapshot = {
    eligibilityMet: false,
    lastListenSampleTimeSec: null,
    listenedMs: 0,
    playerStatus: PlayerStatus.PAUSED,
    positionSec: 0,
    songId: undefined,
    songName: undefined,
    streamingError: undefined,
    streamingResults: [],
    streamingSyncing: false,
    submitted: false,
    targetDurationSec: 240,
    targetPercentage: 75,
    trackDurationMs: 0,
};

type ScrobbleDebugStore = {
    snapshot: ScrobbleDebugSnapshot;
};

export const useScrobbleDebugStore = createWithEqualityFn<ScrobbleDebugStore>()(() => ({
    snapshot: initialSnapshot,
}));

export const useScrobbleDebugSnapshot = () => {
    return useScrobbleDebugStore((state) => state.snapshot);
};

export const publishScrobbleDebug = (partial: Partial<ScrobbleDebugSnapshot>) => {
    useScrobbleDebugStore.setState((state) => ({
        snapshot: { ...state.snapshot, ...partial },
    }));
};
