import type { TrackClassificationItem } from '/@/shared/backend/recommendation';

import { useSyncExternalStore } from 'react';

import { getDesktopBridge } from '/@/renderer/platform/runtime';

export const CURRENT_GENRE_MODEL_VERSION = 'genre-v2';

export interface StoredClassification {
    isLocked: boolean;
    language?: null | string;
    modelVersion?: string;
    primaryGenre: string;
    source: 'model' | 'online' | 'tag' | 'user';
}

const byLibrary = new Map<string, Map<string, StoredClassification>>();
const libraryRevisions = new Map<string, number>();
const listeners = new Set<() => void>();

export function clearClassificationsForTest(): void {
    byLibrary.clear();
    libraryRevisions.clear();
    notify();
}

export function getTrackClassification(
    libraryId?: null | string,
    trackId?: null | string,
): StoredClassification | undefined {
    if (!libraryId || !trackId) return undefined;
    return byLibrary.get(libraryId)?.get(trackId);
}

export function getTrackIdsForGenres(libraryId: string, genreIds: string[]): Set<string> {
    const out = new Set<string>();
    const map = byLibrary.get(libraryId);
    if (!map || genreIds.length === 0) return out;
    const targets = new Set(genreIds.map((g) => g.trim().toLowerCase()).filter(Boolean));
    for (const [trackId, cls] of map.entries()) {
        if (targets.has(cls.primaryGenre.toLowerCase())) {
            out.add(trackId);
        }
    }
    return out;
}

export function isTrackGenreUpToDate(libraryId?: null | string, trackId?: null | string): boolean {
    const cls = getTrackClassification(libraryId, trackId);
    if (!cls) return false;
    return cls.isLocked || cls.modelVersion === CURRENT_GENRE_MODEL_VERSION;
}

export async function refreshLibraryClassifications(libraryId: string): Promise<number> {
    if (!libraryId) return 0;
    const bridge = getDesktopBridge()?.hostBridge?.recommendation;
    if (!bridge?.getClassifications) return 0;
    const res = await bridge.getClassifications({ libraryId });
    const prev = byLibrary.get(libraryId);
    const next = new Map<string, StoredClassification>();
    let changed = !prev;
    for (const item of res?.items ?? []) {
        if (item.trackId && item.primaryGenre) {
            const candidate = toStored(item);
            const existing = prev?.get(item.trackId);
            if (
                existing &&
                existing.primaryGenre === candidate.primaryGenre &&
                existing.language === candidate.language &&
                existing.isLocked === candidate.isLocked &&
                existing.modelVersion === candidate.modelVersion &&
                existing.source === candidate.source
            ) {
                next.set(item.trackId, existing);
            } else {
                changed = true;
                next.set(item.trackId, candidate);
            }
        }
    }
    if (!changed && prev && prev.size !== next.size) {
        changed = true;
    }
    if (changed) {
        byLibrary.set(libraryId, next);
        libraryRevisions.set(libraryId, (libraryRevisions.get(libraryId) ?? 0) + 1);
        notify();
    }
    return next.size;
}

export function removeClassificationsOptimistic(libraryId: string, trackIds: string[]): void {
    const map = byLibrary.get(libraryId);
    if (!map) return;
    for (const tid of trackIds) {
        map.delete(tid);
    }
    libraryRevisions.set(libraryId, (libraryRevisions.get(libraryId) ?? 0) + 1);
    notify();
}

export function setManualClassificationsOptimistic(
    libraryId: string,
    trackIds: string[],
    primaryGenre: string,
): void {
    let map = byLibrary.get(libraryId);
    if (!map) {
        map = new Map();
        byLibrary.set(libraryId, map);
    }
    for (const tid of trackIds) {
        map.set(tid, {
            isLocked: true,
            primaryGenre,
            source: 'user',
        });
    }
    libraryRevisions.set(libraryId, (libraryRevisions.get(libraryId) ?? 0) + 1);
    notify();
}

export function setOnlineClassificationOptimistic(
    libraryId: string,
    trackId: string,
    primaryGenre: string,
): void {
    if (!libraryId || !trackId || !primaryGenre) return;
    let map = byLibrary.get(libraryId);
    if (!map) {
        map = new Map();
        byLibrary.set(libraryId, map);
    }
    if (map.get(trackId)?.isLocked) return;
    map.set(trackId, {
        isLocked: false,
        modelVersion: CURRENT_GENRE_MODEL_VERSION,
        primaryGenre,
        source: 'online',
    });
    libraryRevisions.set(libraryId, (libraryRevisions.get(libraryId) ?? 0) + 1);
    notify();
}

export function useLibraryClassificationCount(libraryId?: null | string): number {
    return useSyncExternalStore(
        subscribe,
        () => (libraryId ? (byLibrary.get(libraryId)?.size ?? 0) : 0),
        () => 0,
    );
}

export function useTrackClassification(
    libraryId?: null | string,
    trackId?: null | string,
): StoredClassification | undefined {
    const revision = useSyncExternalStore(
        subscribe,
        () => (libraryId ? (libraryRevisions.get(libraryId) ?? 0) : 0),
        () => 0,
    );
    if (!revision || !libraryId || !trackId) {
        return getTrackClassification(libraryId, trackId);
    }
    return getTrackClassification(libraryId, trackId);
}

function notify(): void {
    for (const listener of listeners) {
        listener();
    }
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

function toStored(item: TrackClassificationItem): StoredClassification {
    const source: StoredClassification['source'] =
        item.source === 'user' || item.source === 'online' || item.source === 'tag'
            ? item.source
            : 'model';
    return {
        isLocked: Boolean(item.isLocked),
        language: item.language ?? null,
        modelVersion: item.modelVersion,
        primaryGenre: item.primaryGenre,
        source,
    };
}
