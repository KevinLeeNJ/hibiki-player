// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

const queryMocks = vi.hoisted(() => ({
    invalidateQueries: vi.fn(),
    queries: [] as Array<{ queryKey: unknown[]; state: { data: unknown } }>,
}));

vi.mock('/@/renderer/lib/react-query', () => ({
    queryClient: {
        getQueryCache: () => ({
            findAll: ({ predicate }: { predicate: (query: any) => boolean }) =>
                queryMocks.queries.filter(predicate),
        }),
        invalidateQueries: queryMocks.invalidateQueries,
    },
}));
vi.mock('/@/renderer/store', () => ({
    getServerById: () => undefined,
    useSettingsStore: { getState: () => ({ lyrics: { preferLocalLyrics: false } }) },
}));

import {
    invalidateUpgradeableLyricsQueries,
    type LyricsQueryResult,
    shouldRefetchLyricsOnMount,
} from '/@/renderer/features/lyrics/api/lyrics-api';
import { LyricSource, type ProviderLyricsResult } from '/@/shared/types/domain-types';

const makeProviderResult = (timingGranularity: 'line' | 'word' = 'line'): ProviderLyricsResult => ({
    lyrics: {
        artist: 'Artist',
        lyrics: [{ startMs: 0, text: 'Line' }],
        name: 'Song',
        offsetMs: null,
        remote: true,
        source: LyricSource.NETEASE,
        timingGranularity,
    },
    romanization: null,
    translation: null,
});

const baseResult = (overrides: Partial<LyricsQueryResult> = {}): LyricsQueryResult => ({
    bindingSaved: true,
    local: null,
    overrideData: null,
    overrideSelection: null,
    remoteAuto: null,
    selected: null,
    selectedOffsetMs: null,
    selectedRomanization: null,
    selectedStructuredIndex: 0,
    selectedSynced: false,
    selectedTranslation: null,
    suppressRemoteAuto: false,
    ...overrides,
});

describe('shouldRefetchLyricsOnMount', () => {
    it('refetches when query data is absent', () => {
        expect(shouldRefetchLyricsOnMount(undefined, false)).toBe(true);
    });

    it('skips refetch when a manual override is already loaded', () => {
        const data = baseResult({
            overrideData: makeProviderResult('line'),
            overrideSelection: {
                artist: 'Artist',
                id: '123',
                name: 'Song',
                remote: true,
                source: LyricSource.NETEASE,
            },
        });
        expect(shouldRefetchLyricsOnMount(data, false)).toBe(false);
    });

    it('refetches when an override selection exists without loaded data', () => {
        const data = baseResult({
            overrideData: null,
            overrideSelection: {
                artist: 'Artist',
                id: '123',
                name: 'Song',
                remote: true,
                source: LyricSource.NETEASE,
            },
        });
        expect(shouldRefetchLyricsOnMount(data, false)).toBe(true);
    });

    it('skips refetch when preferLocalLyrics is enabled and local lyrics exist', () => {
        const data = baseResult({
            local: [
                {
                    artist: 'Artist',
                    lang: 'en',
                    lyrics: [{ startMs: 0, text: 'Local' }],
                    name: 'Song',
                    remote: false,
                    source: 'Library',
                    synced: true,
                },
            ],
        });
        expect(shouldRefetchLyricsOnMount(data, true)).toBe(false);
    });

    it('refetches when preferLocalLyrics is enabled but local lyrics are empty', () => {
        expect(shouldRefetchLyricsOnMount(baseResult({ local: null }), true)).toBe(true);
    });

    it('skips refetch when remoteAuto already holds final word-level lyrics', () => {
        const data = baseResult({ remoteAuto: makeProviderResult('word') });
        expect(shouldRefetchLyricsOnMount(data, false)).toBe(false);
    });

    it('refetches when remoteAuto only has line-level lyrics so cascade can upgrade', () => {
        const data = baseResult({ remoteAuto: makeProviderResult('line') });
        expect(shouldRefetchLyricsOnMount(data, false)).toBe(true);
    });
});

describe('invalidateUpgradeableLyricsQueries', () => {
    it('invalidates only cached song lyrics queries that can still upgrade to word-level', () => {
        queryMocks.invalidateQueries.mockClear();
        queryMocks.queries = [
            {
                queryKey: ['songs', 'srv-1', 'lyrics', { songId: 'line-only' }],
                state: { data: baseResult({ remoteAuto: makeProviderResult('line') }) },
            },
            {
                queryKey: ['songs', 'srv-1', 'lyrics', { songId: 'already-word' }],
                state: { data: baseResult({ remoteAuto: makeProviderResult('word') }) },
            },
            {
                queryKey: ['songs', 'srv-1', 'lyrics', { songId: 'manual-override' }],
                state: {
                    data: baseResult({
                        overrideData: makeProviderResult('line'),
                        overrideSelection: {
                            artist: 'Artist',
                            id: '123',
                            name: 'Song',
                            remote: true,
                            source: LyricSource.NETEASE,
                        },
                    }),
                },
            },
            {
                queryKey: ['songs', 'srv-1', 'detail', { songId: 'not-lyrics' }],
                state: { data: {} },
            },
        ];

        const invalidatedCount = invalidateUpgradeableLyricsQueries();

        expect(invalidatedCount).toBe(1);
        expect(queryMocks.invalidateQueries).toHaveBeenCalledTimes(1);
        expect(queryMocks.invalidateQueries).toHaveBeenCalledWith({
            exact: true,
            queryKey: ['songs', 'srv-1', 'lyrics', { songId: 'line-only' }],
            refetchType: 'active',
        });
    });
});
