import { queryOptions } from '@tanstack/react-query';

import { fetchLocalLyrics, hasLocalLyrics, type LocalLyrics } from './local-lyrics';
import { type BindingState, resolveLyricsBinding, saveLyricsBinding } from './lyrics-binding';
import { getLyricsService } from './lyrics-service';
import {
    fetchRemoteLyricsAuto,
    fetchRemoteLyricsById,
    fetchWordLevelCascade,
} from './remote-lyrics';

import { queryKeys } from '/@/renderer/api/query-keys';
import {
    getDefaultStructuredIndex,
    hasLyricsContent,
    lyricsHasWordCues,
} from '/@/renderer/features/lyrics/api/lyrics-utils';
import { queryClient, QueryHookArgs } from '/@/renderer/lib/react-query';
import { useSettingsStore } from '/@/renderer/store';
import {
    FullLyricsMetadata,
    InternetProviderLyricSearchResponse,
    LyricGetQuery,
    LyricSearchQuery,
    LyricsQuery,
    ProviderLyricsResult,
    QueueSong,
    RemoteLyricsAutoResult,
    StructuredLyric,
    SynchronizedLyrics,
} from '/@/shared/types/domain-types';
import { LyricSource } from '/@/shared/types/domain-types';

export type LyricsQueryResult = BindingState & {
    local: LocalLyrics;
    overrideData: null | ProviderLyricsResult;
    remoteAuto: null | ProviderLyricsResult;
    selected: FullLyricsMetadata | null | StructuredLyric;
    selectedRomanization: null | SynchronizedLyrics;
    selectedStructuredIndex: number;
    selectedSynced: boolean;
    selectedTranslation: null | SynchronizedLyrics;
    suppressRemoteAuto: boolean;
};

// Generation guards late background upgrades: a resolve only applies while the key's
// generation still matches the one captured when the fetch started.
const MAX_LYRICS_GENERATIONS = 200;
const generations = new Map<string, number>();

export const bumpLyricsGeneration = (key: readonly unknown[]): void => {
    const id = JSON.stringify(key);
    const next = (generations.get(id) ?? 0) + 1;
    if (generations.has(id)) {
        generations.delete(id);
    } else if (generations.size >= MAX_LYRICS_GENERATIONS) {
        const oldest = generations.keys().next().value;
        if (oldest !== undefined) {
            generations.delete(oldest);
        }
    }
    generations.set(id, next);
};

const currentGeneration = (key: readonly unknown[]): number =>
    generations.get(JSON.stringify(key)) ?? 0;

/** Quality rank used to decide whether a background remote result may upgrade the display. */
const qualityRank = (selected: FullLyricsMetadata | null | StructuredLyric): number => {
    if (!selected || !('lyrics' in selected)) return 0;
    if (!Array.isArray(selected.lyrics)) return 1;
    return lyricsHasWordCues(selected.lyrics) ? 3 : 2;
};

export function computeSelectedFromResult(
    result: Pick<
        LyricsQueryResult,
        'local' | 'overrideData' | 'overrideSelection' | 'remoteAuto' | 'selectedOffsetMs'
    >,
    preferLocalLyrics: boolean,
    selectedStructuredIndex: number,
): {
    selected: FullLyricsMetadata | null | StructuredLyric;
    selectedRomanization: null | SynchronizedLyrics;
    selectedSynced: boolean;
    selectedTranslation: null | SynchronizedLyrics;
} {
    const { local, overrideData, overrideSelection, remoteAuto, selectedOffsetMs } = result;

    const fromProvider = (provider: ProviderLyricsResult, remote: boolean) => ({
        selected: { ...provider.lyrics, offsetMs: selectedOffsetMs, remote },
        selectedRomanization: provider.romanization,
        selectedSynced: Array.isArray(provider.lyrics.lyrics),
        selectedTranslation: provider.translation,
    });

    // Override takes precedence over local and remote lyrics in all scenarios if available
    if (overrideSelection) {
        return overrideData
            ? fromProvider(overrideData, overrideSelection.remote ?? true)
            : selectLocal(local, selectedStructuredIndex);
    }

    // Local preference applies when the library has usable lyrics.
    if (preferLocalLyrics && hasLocalLyrics(local)) {
        return selectLocal(local, selectedStructuredIndex);
    }

    if (remoteAuto) {
        return fromProvider(remoteAuto, true);
    }

    return selectLocal(local, selectedStructuredIndex);
}

const selectLocal = (local: LocalLyrics, selectedStructuredIndex: number) => {
    const empty = {
        selectedRomanization: null,
        selectedTranslation: null,
    };

    if (Array.isArray(local) && local.length > 0) {
        const item = local[Math.min(selectedStructuredIndex, local.length - 1)];
        return { selected: item, selectedSynced: item.synced, ...empty };
    }

    if (local && !Array.isArray(local) && hasLyricsContent(local.lyrics)) {
        return {
            selected: local,
            selectedSynced: Array.isArray(local.lyrics),
            ...empty,
        };
    }

    return { selected: null, selectedSynced: false, ...empty };
};

export function getDisplayOffset(
    selected: FullLyricsMetadata | null | StructuredLyric,
    storedOffsetMs: null | number,
    selectedStructuredIndex: number,
    local: LocalLyrics,
    defaultOffsetMs = 0,
): number {
    if (selected && 'offsetMs' in selected && selected.offsetMs != null) {
        return selected.offsetMs;
    }

    if (Array.isArray(local) && local.length > 0) {
        const item = local[Math.min(selectedStructuredIndex, local.length - 1)];
        if (item.offsetMs != null) {
            return item.offsetMs;
        }
    }

    return storedOffsetMs ?? defaultOffsetMs;
}

const emptyResult = (): LyricsQueryResult => ({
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
});

/**
 * Display the primary remote result, then run the word-level cascade in the background when the
 * primary is not word-level. Every upgrade flows through the same quality/generation guards so a
 * late result never downgrades the display or leaks across a song change.
 */
const scheduleRemoteAutoUpgrade = (args: {
    generation: number;
    lyricsKey: readonly unknown[];
    primary?: RemoteLyricsAutoResult;
    serverId: string;
    signal: AbortSignal;
    song: QueueSong;
}): void => {
    const { generation, lyricsKey, primary, serverId, signal, song } = args;

    const applyRemoteUpgrade = (candidate: ProviderLyricsResult) => {
        const currentPreferLocal = useSettingsStore.getState().lyrics.preferLocalLyrics;
        queryClient.setQueryData<LyricsQueryResult>(lyricsKey, (current) => {
            if (!current || current.suppressRemoteAuto || current.overrideSelection) {
                return current;
            }
            const upgraded = computeSelectedFromResult(
                { ...current, remoteAuto: candidate },
                currentPreferLocal,
                current.selectedStructuredIndex,
            );
            // Only upgrade when at least as good as what is displayed; never downgrade word to line.
            if (qualityRank(upgraded.selected) < qualityRank(current.selected)) {
                return current;
            }
            return { ...current, remoteAuto: candidate, ...upgraded };
        });
    };

    const isCurrent = () => !signal.aborted && currentGeneration(lyricsKey) === generation;

    const upgrade = async () => {
        if (!isCurrent()) return;
        const { fallbacks, result } = primary ?? (await fetchRemoteLyricsAuto(song, serverId));
        if (!isCurrent() || !result) return;
        if (!primary) applyRemoteUpgrade(result);

        if (result.lyrics.timingGranularity === 'word' || !fallbacks.length) return;
        const upgraded = await fetchWordLevelCascade(fallbacks, song, serverId);
        if (isCurrent() && upgraded) applyRemoteUpgrade(upgraded);
    };

    // Let React Query publish the initial result before an immediate IPC result updates it.
    setTimeout(() => void upgrade(), 0);
};

const resolveSongLyrics = async (
    serverId: string,
    lyricsKey: readonly unknown[],
    song: QueueSong,
    signal: AbortSignal,
): Promise<LyricsQueryResult> => {
    const previous = queryClient.getQueryData<LyricsQueryResult>(lyricsKey);
    const { fetch, preferLocalLyrics } = useSettingsStore.getState().lyrics;
    bumpLyricsGeneration(lyricsKey);
    const generation = currentGeneration(lyricsKey);

    const [local, { overrideData, ...binding }] = await Promise.all([
        fetchLocalLyrics({ serverId, signal, song }),
        resolveLyricsBinding(serverId, song, previous).then(async (binding) => ({
            ...binding,
            overrideData: binding.overrideSelection
                ? await fetchRemoteLyricsById({
                      remoteSongId: binding.overrideSelection.id,
                      remoteSource: binding.overrideSelection.source as LyricSource,
                  })
                : null,
        })),
    ]);
    signal.throwIfAborted();

    const hasLocal = hasLocalLyrics(local);
    const fetchRemote =
        fetch &&
        !previous?.suppressRemoteAuto &&
        !binding.overrideSelection &&
        !(preferLocalLyrics && hasLocal);
    // Wait for remote lookup only when there is nothing from the library to show immediately.
    const primary =
        fetchRemote && !hasLocal ? await fetchRemoteLyricsAuto(song, serverId) : undefined;
    signal.throwIfAborted();
    const selectedStructuredIndex =
        previous?.selectedStructuredIndex ??
        (Array.isArray(local) ? getDefaultStructuredIndex(local) : 0);
    const base = {
        ...emptyResult(),
        ...binding,
        local,
        overrideData,
        remoteAuto: primary?.result ?? null,
        selectedStructuredIndex,
    };
    if (fetchRemote) {
        scheduleRemoteAutoUpgrade({
            generation,
            lyricsKey,
            primary,
            serverId,
            signal,
            song,
        });
    }
    return {
        ...base,
        ...computeSelectedFromResult(base, preferLocalLyrics, selectedStructuredIndex),
    };
};

/** Write the displayed manual choice to the store, leaving it pending when that fails. */
export const persistLyricsBinding = async (
    lyricsKey: readonly unknown[],
    song: QueueSong,
): Promise<void> => {
    const data = queryClient.getQueryData<LyricsQueryResult>(lyricsKey);
    if (!data || !(await saveLyricsBinding(song._serverId, song, data))) return;
    queryClient.setQueryData<LyricsQueryResult>(lyricsKey, (current) => {
        const isUnchanged =
            current?.overrideSelection === data.overrideSelection &&
            current?.selectedOffsetMs === data.selectedOffsetMs;
        return current && isUnchanged ? { ...current, bindingSaved: true } : current;
    });
};

/**
 * Invalidates cached song lyrics queries that can still be upgraded to word-level lyrics
 * (e.g. after the user enables additional lyric providers). Active views refetch immediately;
 * inactive cached songs upgrade on next mount while already word-synced or pinned songs stay intact.
 */
export function invalidateUpgradeableLyricsQueries(): number {
    const preferLocalLyrics = useSettingsStore.getState().lyrics.preferLocalLyrics;
    const queries = queryClient.getQueryCache().findAll({
        predicate: (query) => {
            const key = query.queryKey;
            if (!Array.isArray(key) || key[0] !== 'songs' || key[2] !== 'lyrics') {
                return false;
            }
            return shouldRefetchLyricsOnMount(
                query.state.data as LyricsQueryResult | undefined,
                preferLocalLyrics,
            );
        },
    });

    for (const query of queries) {
        void queryClient.invalidateQueries({
            exact: true,
            queryKey: query.queryKey,
            refetchType: 'active',
        });
    }

    return queries.length;
}

/** Skip redundant mount refetches when final word-level, override, or preferred local lyrics exist. */
export function shouldRefetchLyricsOnMount(
    data: LyricsQueryResult | undefined,
    preferLocalLyrics: boolean,
): boolean {
    if (!data) {
        return true;
    }
    if (data.overrideSelection && data.overrideData) {
        return false;
    }
    if (preferLocalLyrics && hasLocalLyrics(data.local)) {
        return false;
    }
    if (data.remoteAuto?.lyrics.timingGranularity === 'word') {
        return false;
    }
    return true;
}

export const lyricsQueries = {
    search: (args: Omit<QueryHookArgs<LyricSearchQuery>, 'serverId'>) => {
        const sources = useSettingsStore.getState().lyrics.sources;
        return queryOptions({
            gcTime: 1000 * 60 * 1,
            queryFn: () => {
                const service = getLyricsService();
                if (service) {
                    return service.searchRemoteLyrics(args.query, sources);
                }
                return {} as Record<LyricSource, InternetProviderLyricSearchResponse[]>;
            },
            queryKey: queryKeys.songs.lyricsSearch(args.query, sources),
            staleTime: 1000 * 60 * 1,
            ...args.options,
        });
    },
    songLyrics: (args: QueryHookArgs<LyricsQuery>, song: QueueSong | undefined) => {
        const lyricsKey = queryKeys.songs.lyrics(args.serverId, args.query);
        return queryOptions({
            gcTime: Infinity,
            networkMode: 'always',
            queryFn: async ({ signal }) =>
                song ? resolveSongLyrics(args.serverId, lyricsKey, song, signal) : emptyResult(),
            queryKey: lyricsKey,
            // Re-run on mount only when a higher-quality word-level upgrade or missing
            // override/local lyrics may still be resolved.
            refetchOnMount: (query) =>
                shouldRefetchLyricsOnMount(
                    query.state.data,
                    useSettingsStore.getState().lyrics.preferLocalLyrics,
                )
                    ? 'always'
                    : false,
            staleTime: Infinity,
            ...args.options,
        });
    },
    songLyricsByRemoteId: (args: QueryHookArgs<Partial<LyricGetQuery>>) => {
        return queryOptions({
            gcTime: Infinity,
            queryFn: async () => {
                const q = args.query;
                if (!q?.remoteSongId || !q?.remoteSource) return null;
                return fetchRemoteLyricsById({
                    remoteSongId: q.remoteSongId,
                    remoteSource: q.remoteSource as LyricSource,
                });
            },
            queryKey: queryKeys.songs.lyricsByRemoteId(args.query),
            staleTime: (query) => (query.state.data ? Infinity : 0),
            ...args.options,
        });
    },
};
