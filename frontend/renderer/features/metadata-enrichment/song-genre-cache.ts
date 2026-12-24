import { useMemo, useSyncExternalStore } from 'react';

import {
    fetchCachedSongGenres,
    fetchEnrichedMetadata,
    normalizeTrackTitleKey,
} from './metadata-enrichment-service';

import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { MetadataCachedGenresItem } from '/@/shared/backend/streaming';
import { Genre, LibraryItem, ServerType, Song } from '/@/shared/types/domain-types';
import { normalizeCanonicalGenre } from '/@/shared/utils/canonical-genre';

export interface BatchGenreEnrichmentOptions {
    concurrency?: number;
    enabledPlatforms: string[];
    lastfmApiKey?: string;
    signal?: AbortSignal;
}

export type SongGenreLookupTarget = Pick<
    Song,
    | '_serverId'
    | '_serverType'
    | 'album'
    | 'artistName'
    | 'artists'
    | 'duration'
    | 'genres'
    | 'id'
    | 'name'
>;

interface GenreEntry {
    materialized: Map<string, Genre[]>;
    names: readonly string[];
}

const EMPTY_GENRES: Genre[] = [];
const DEFAULT_BATCH_CONCURRENCY = 2;
const MAX_ENTRIES = 2000;
const MAX_TRACKED_KEYS = 4000;

const entriesById = new Map<string, GenreEntry>();
const entriesByContent = new Map<string, GenreEntry>();
const keyRevisions = new Map<string, number>();
const listenersByKey = new Map<string, Set<() => void>>();
const pendingListeners = new Set<() => void>();
let notifyScheduled = false;

const backfilledLocalGenreKeys = new Set<string>();
const hydratedCacheKeys = new Set<string>();
const enrichedAttemptKeys = new Set<string>();
const inFlightEnrichKeys = new Set<string>();

export function clearSongGenreCache(): void {
    entriesById.clear();
    entriesByContent.clear();
    keyRevisions.clear();
    listenersByKey.clear();
    pendingListeners.clear();
    notifyScheduled = false;
    backfilledLocalGenreKeys.clear();
    hydratedCacheKeys.clear();
    enrichedAttemptKeys.clear();
    inFlightEnrichKeys.clear();
}

export function getCachedSongGenres(song?: null | SongGenreLookupTarget): Genre[] {
    if (!song) {
        return EMPTY_GENRES;
    }
    const idKey = getSongIdentityKey(song);
    const contentKey = getSongContentKey(song);
    const entry =
        (idKey ? entriesById.get(idKey) : undefined) ??
        (contentKey ? entriesByContent.get(contentKey) : undefined);
    if (!entry || entry.names.length === 0) {
        return EMPTY_GENRES;
    }
    return materializeGenres(entry, song);
}

export function getSongContentKey(
    song?: null | Pick<Song, 'artistName' | 'artists' | 'duration' | 'name'>,
): string {
    if (!song) {
        return '';
    }
    const titleKey = normalizeTrackTitleKey(song.name ?? '');
    if (!titleKey) {
        return '';
    }
    const artistRaw = song.artistName?.trim() || song.artists?.[0]?.name?.trim() || '';
    const artistKey = normalizeTrackTitleKey(artistRaw);
    const durationSec =
        typeof song.duration === 'number' && song.duration > 0
            ? Math.round(song.duration / 1000)
            : 0;
    return `${titleKey}::${artistKey}::${durationSec}`;
}

export function getSongIdentityKey(song?: null | Pick<Song, '_serverId' | 'id'>): string {
    if (!song?._serverId || !song?.id) {
        return '';
    }
    return `${song._serverId}:${song.id}`;
}

export async function hydrateCachedGenres(
    songs: Song[],
    enabledPlatforms: string[],
): Promise<void> {
    if (songs.length === 0 || enabledPlatforms.length === 0) {
        return;
    }

    const platformsKey = enabledPlatforms.join(',');
    const seenKeys = new Set<string>();
    const pendingSongs: Song[] = [];
    const pendingItems: MetadataCachedGenresItem[] = [];
    const backfillsByServer = new Map<string, Array<{ genres: string[]; trackId: string }>>();

    for (const song of songs) {
        if (!song || !song.name?.trim() || (song.genres && song.genres.length > 0)) {
            continue;
        }
        const songKey = getSongDedupKey(song);
        if (!songKey || seenKeys.has(songKey)) {
            continue;
        }
        seenKeys.add(songKey);

        const existing = getCachedSongGenres(song);
        if (existing.length > 0) {
            queueLocalBackfillItem(
                backfillsByServer,
                song,
                existing.map((g) => g.name),
            );
            continue;
        }

        const hydrateKey = `${songKey}|${platformsKey}`;
        if (hydratedCacheKeys.has(hydrateKey)) {
            continue;
        }

        pendingSongs.push(song);
        pendingItems.push({
            artist: getArtistHint(song) ?? null,
            durationMs: getDurationMsHint(song) ?? null,
            enabledPlatforms,
            name: song.name.trim(),
        });
    }

    if (pendingItems.length > 0) {
        const cachedLists = await fetchCachedSongGenres(pendingItems).catch(() =>
            pendingItems.map(() => [] as string[]),
        );
        for (let i = 0; i < pendingSongs.length; i += 1) {
            const song = pendingSongs[i];
            const songKey = getSongDedupKey(song);
            if (songKey) {
                addBoundedSet(hydratedCacheKeys, `${songKey}|${platformsKey}`, MAX_TRACKED_KEYS);
            }
            const genres = normalizeGenreNames(cachedLists[i] ?? []);
            if (genres.length === 0) {
                continue;
            }
            setCachedSongGenres(song, genres);
            queueLocalBackfillItem(backfillsByServer, song, genres);
        }
    }

    await flushLocalGenreBackfills(backfillsByServer);
}

export function isLocalGenreBackfilled(serverId: string, trackId: string): boolean {
    return backfilledLocalGenreKeys.has(`${serverId}:${trackId}`);
}

export function isLocalSongEligibleForGenreBackfill(
    song?: null | Pick<Song, '_serverId' | '_serverType' | 'genres' | 'id'>,
): boolean {
    return Boolean(
        song &&
        song.id &&
        song._serverType === ServerType.LOCAL &&
        song._serverId &&
        !song._serverId.startsWith('online:') &&
        (!song.genres || song.genres.length === 0),
    );
}

export function markLocalGenreBackfilled(serverId: string, trackId: string): void {
    backfilledLocalGenreKeys.add(`${serverId}:${trackId}`);
}

export async function scheduleBatchSongGenreEnrichment(
    songs: Song[],
    options: BatchGenreEnrichmentOptions,
): Promise<void> {
    const {
        concurrency = DEFAULT_BATCH_CONCURRENCY,
        enabledPlatforms,
        lastfmApiKey,
        signal,
    } = options;
    if (songs.length === 0 || enabledPlatforms.length === 0 || signal?.aborted) {
        return;
    }

    const platformsKey = enabledPlatforms.join(',');
    const queue = collectEnrichCandidates(songs, platformsKey);
    if (queue.length === 0) {
        return;
    }

    const pendingBackfills = new Map<string, Array<{ genres: string[]; trackId: string }>>();
    let flushScheduled = false;
    let nextIndex = 0;

    const scheduleFlush = () => {
        if (flushScheduled) {
            return;
        }
        flushScheduled = true;
        queueMicrotask(() => {
            flushScheduled = false;
            if (pendingBackfills.size === 0) {
                return;
            }
            const snapshot = new Map(pendingBackfills);
            pendingBackfills.clear();
            void flushLocalGenreBackfills(snapshot);
        });
    };

    const workerCount = Math.max(1, Math.min(concurrency, queue.length));
    const runWorker = async () => {
        while (nextIndex < queue.length && !signal?.aborted) {
            const song = queue[nextIndex];
            nextIndex += 1;

            const songKey = getSongDedupKey(song);
            if (!songKey || getCachedSongGenres(song).length > 0) {
                continue;
            }
            const attemptKey = `${songKey}|${platformsKey}`;
            if (inFlightEnrichKeys.has(attemptKey) || enrichedAttemptKeys.has(attemptKey)) {
                continue;
            }

            inFlightEnrichKeys.add(attemptKey);
            try {
                const res = await fetchEnrichedMetadata(
                    {
                        album: song.album?.trim() || undefined,
                        artist: getArtistHint(song),
                        durationMs: getDurationMsHint(song),
                        enabledPlatforms,
                        entityType: 'song',
                        lastfmApiKey: lastfmApiKey || undefined,
                        missingFields: ['genres'],
                        name: song.name.trim(),
                    },
                    { signal },
                ).catch(() => null);

                if (!res && signal?.aborted) {
                    continue;
                }
                addBoundedSet(enrichedAttemptKeys, attemptKey, MAX_TRACKED_KEYS);
                const genres = normalizeGenreNames(res?.genres ?? []);
                if (genres.length > 0) {
                    setCachedSongGenres(song, genres);
                    if (queueLocalBackfillItem(pendingBackfills, song, genres)) {
                        scheduleFlush();
                    }
                }
            } finally {
                inFlightEnrichKeys.delete(attemptKey);
            }
        }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    if (pendingBackfills.size > 0) {
        const snapshot = new Map(pendingBackfills);
        pendingBackfills.clear();
        await flushLocalGenreBackfills(snapshot);
    }
}

export function setCachedSongGenres(
    song: SongGenreLookupTarget,
    genres: ReadonlyArray<Genre | string>,
): void {
    const names = normalizeGenreNames(genres);
    if (names.length === 0) {
        return;
    }

    const idKey = getSongIdentityKey(song);
    const contentKey = getSongContentKey(song);
    if (!idKey && !contentKey) {
        return;
    }

    const existing =
        (idKey ? entriesById.get(idKey) : undefined) ??
        (contentKey ? entriesByContent.get(contentKey) : undefined);

    if (existing && arraysEqual(existing.names, names)) {
        if (idKey && !entriesById.has(idKey)) {
            setBoundedMap(entriesById, idKey, existing, MAX_ENTRIES);
            bumpKey(idKey);
        }
        if (contentKey && !entriesByContent.has(contentKey)) {
            setBoundedMap(entriesByContent, contentKey, existing, MAX_ENTRIES);
            bumpKey(contentKey);
        }
        return;
    }

    const entry: GenreEntry = {
        materialized: new Map(),
        names,
    };
    if (idKey) {
        setBoundedMap(entriesById, idKey, entry, MAX_ENTRIES);
        bumpKey(idKey);
    }
    if (contentKey) {
        setBoundedMap(entriesByContent, contentKey, entry, MAX_ENTRIES);
        bumpKey(contentKey);
    }
}

export function unmarkLocalGenreBackfilled(serverId: string, trackId: string): void {
    backfilledLocalGenreKeys.delete(`${serverId}:${trackId}`);
}

export function useSongGenres(song?: null | SongGenreLookupTarget): Genre[] {
    const idKey = getSongIdentityKey(song);
    const contentKey = getSongContentKey(song);
    const revision = useSyncExternalStore(
        (listener) => subscribeSongKeys(idKey, contentKey, listener),
        () =>
            `${idKey ? (keyRevisions.get(idKey) ?? 0) : 0}:${contentKey ? (keyRevisions.get(contentKey) ?? 0) : 0}`,
        () => '0:0',
    );

    return useMemo(() => {
        if (!revision || !song) {
            return EMPTY_GENRES;
        }
        if (song.genres && song.genres.length > 0) {
            return song.genres;
        }
        return getCachedSongGenres(song);
    }, [revision, song]);
}

function addBoundedSet<T>(set: Set<T>, value: T, max: number): void {
    if (set.has(value)) {
        set.delete(value);
    }
    set.add(value);
    while (set.size > max) {
        const oldest = set.values().next();
        if (oldest.done) {
            break;
        }
        set.delete(oldest.value);
    }
}

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
    if (a.length !== b.length) {
        return false;
    }
    for (let i = 0; i < a.length; i += 1) {
        if (a[i] !== b[i]) {
            return false;
        }
    }
    return true;
}

function bumpKey(key: string): void {
    keyRevisions.set(key, (keyRevisions.get(key) ?? 0) + 1);
    const listeners = listenersByKey.get(key);
    if (!listeners) {
        return;
    }
    for (const listener of listeners) {
        pendingListeners.add(listener);
    }
    if (!notifyScheduled) {
        notifyScheduled = true;
        queueMicrotask(flushPendingListeners);
    }
}

function collectEnrichCandidates(songs: Song[], platformsKey: string): Song[] {
    const seen = new Set<string>();
    const out: Song[] = [];
    for (const song of songs) {
        if (!song || !song.name?.trim() || (song.genres && song.genres.length > 0)) {
            continue;
        }
        if (getCachedSongGenres(song).length > 0) {
            continue;
        }
        const songKey = getSongDedupKey(song);
        if (!songKey || seen.has(songKey)) {
            continue;
        }
        const attemptKey = `${songKey}|${platformsKey}`;
        if (enrichedAttemptKeys.has(attemptKey) || inFlightEnrichKeys.has(attemptKey)) {
            continue;
        }
        seen.add(songKey);
        out.push(song);
    }
    return out;
}

async function flushLocalGenreBackfills(
    backfillsByServer: Map<string, Array<{ genres: string[]; trackId: string }>>,
): Promise<void> {
    if (backfillsByServer.size === 0) {
        return;
    }
    const localLibrary = getDesktopBridge()?.hostBridge?.localLibrary;
    if (!localLibrary?.query) {
        return;
    }
    const tasks: Array<Promise<unknown>> = [];
    for (const [serverId, items] of backfillsByServer.entries()) {
        if (items.length === 0) {
            continue;
        }
        for (const item of items) {
            markLocalGenreBackfilled(serverId, item.trackId);
        }
        const promise = localLibrary.query(serverId, 'backfillGenresBatch', { items }).catch(() => {
            for (const item of items) {
                unmarkLocalGenreBackfilled(serverId, item.trackId);
            }
        });
        tasks.push(promise);
    }
    await Promise.all(tasks);
}

function flushPendingListeners(): void {
    notifyScheduled = false;
    if (pendingListeners.size === 0) {
        return;
    }
    const listeners = [...pendingListeners];
    pendingListeners.clear();
    for (const listener of listeners) {
        listener();
    }
}

function getArtistHint(song: SongGenreLookupTarget): string | undefined {
    return song.artistName?.trim() || song.artists?.[0]?.name?.trim() || undefined;
}

function getDurationMsHint(song: SongGenreLookupTarget): number | undefined {
    return typeof song.duration === 'number' && song.duration > 0
        ? Math.round(song.duration)
        : undefined;
}

function getSongDedupKey(song: SongGenreLookupTarget): string {
    return getSongIdentityKey(song) || getSongContentKey(song);
}

function materializeGenres(entry: GenreEntry, song: SongGenreLookupTarget): Genre[] {
    const serverId = song._serverId ?? '';
    const isLocalNonOnline =
        song._serverType === ServerType.LOCAL &&
        Boolean(serverId) &&
        !serverId.startsWith('online:');
    const cacheKey = `${serverId}|${isLocalNonOnline ? '1' : '0'}`;
    const cached = entry.materialized.get(cacheKey);
    if (cached) {
        return cached;
    }
    const built: Genre[] = entry.names.map((name) => ({
        _itemType: LibraryItem.GENRE,
        _serverId: serverId,
        _serverType: song._serverType ?? ServerType.LOCAL,
        albumCount: null,
        id: isLocalNonOnline ? name : '',
        imageId: null,
        imageUrl: null,
        name,
        songCount: null,
    }));
    entry.materialized.set(cacheKey, built);
    return built;
}

function normalizeGenreNames(genres: ReadonlyArray<Genre | string>): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of genres) {
        const raw = typeof item === 'string' ? item : item?.name;
        const canonical = normalizeCanonicalGenre(raw);
        if (!canonical) {
            continue;
        }
        const lower = canonical.toLowerCase();
        if (seen.has(lower)) {
            continue;
        }
        seen.add(lower);
        out.push(canonical);
    }
    return out;
}

function queueLocalBackfillItem(
    backfillsByServer: Map<string, Array<{ genres: string[]; trackId: string }>>,
    song: Song,
    genres: string[],
): boolean {
    if (!isLocalSongEligibleForGenreBackfill(song) || genres.length === 0) {
        return false;
    }
    if (isLocalGenreBackfilled(song._serverId, song.id)) {
        return false;
    }
    const existing = backfillsByServer.get(song._serverId) ?? [];
    if (existing.some((item) => item.trackId === song.id)) {
        return false;
    }
    existing.push({ genres, trackId: song.id });
    backfillsByServer.set(song._serverId, existing);
    return true;
}

function setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
    if (map.has(key)) {
        map.delete(key);
    }
    map.set(key, value);
    while (map.size > max) {
        const oldest = map.keys().next();
        if (oldest.done) {
            break;
        }
        map.delete(oldest.value);
    }
}

function subscribeSongKeys(idKey: string, contentKey: string, listener: () => void): () => void {
    const keys = [idKey, contentKey].filter(Boolean);
    if (keys.length === 0) {
        return () => {};
    }
    for (const key of keys) {
        let set = listenersByKey.get(key);
        if (!set) {
            set = new Set();
            listenersByKey.set(key, set);
        }
        set.add(listener);
    }
    return () => {
        pendingListeners.delete(listener);
        for (const key of keys) {
            const set = listenersByKey.get(key);
            if (!set) {
                continue;
            }
            set.delete(listener);
            if (set.size === 0) {
                listenersByKey.delete(key);
            }
        }
    };
}
