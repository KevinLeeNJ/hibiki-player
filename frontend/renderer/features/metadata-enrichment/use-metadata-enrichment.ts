import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';

import {
    fetchEnrichedMetadata,
    getEnabledEnrichmentPlatforms,
    wrapEnrichedImageUrl,
} from './metadata-enrichment-service';

import { queryKeys } from '/@/renderer/api/query-keys';
import {
    isTrackGenreUpToDate,
    setOnlineClassificationOptimistic,
} from '/@/renderer/features/recommendation/classification-store';
import { isOnlineSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import { queryClient as appQueryClient } from '/@/renderer/lib/react-query';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import {
    useExternalLinks,
    useLastfmApiKey,
    useSettingsStore,
} from '/@/renderer/store/settings.store';
import { EnrichedMetadata, SongAnchorHint } from '/@/shared/backend/streaming';
import { Album, AlbumArtist, Artist, LibraryItem, Song } from '/@/shared/types/domain-types';
import { type CoverCachePriority } from '/@/shared/utils/cover-cache-url';

const STALE_MS = 1000 * 60 * 30;
const ENRICHED_THUMBNAIL_SIZE = 240;
const ENRICHED_DETAIL_SIZE = 500;

export interface EnrichedEntityImageOptions {
    artistName?: null | string;
    durationMs?: null | number;
    enabled?: boolean;
    hasPrimaryError?: boolean;
    hasPrimaryImage?: boolean;
    itemType: LibraryItem;
    name?: null | string;
    priority?: CoverCachePriority;
    uploadedImage?: boolean;
}

interface EnrichmentQueryOptions {
    album?: string;
    artist?: string;
    durationMs?: number;
    enabled: boolean;
    entityType: 'album' | 'artist' | 'song';
    missingFields: string[];
    name: string | undefined;
    sampleSongs?: SongAnchorHint[];
}

export function getEnabledEnrichmentPlatformsFromStore(): string[] {
    try {
        if (typeof useSettingsStore?.getState !== 'function') {
            return [];
        }
        const general = useSettingsStore.getState()?.general;
        if (!general) {
            return [];
        }
        return getEnabledEnrichmentPlatforms(general);
    } catch {
        return [];
    }
}

export function isUnknownAlbumName(name?: null | string): boolean {
    const trimmed = (name ?? '').trim().toLowerCase();
    return !trimmed || trimmed === '[unknown album]' || trimmed === 'unknown album';
}

export function toSongAnchorHints(
    songs: Array<Pick<Song, 'album' | 'artistName' | 'duration' | 'name'>> | undefined,
    max = 2,
): SongAnchorHint[] {
    if (!songs || songs.length === 0 || max <= 0) return [];
    const out: SongAnchorHint[] = [];
    for (const s of songs) {
        const title = (s.name ?? '').trim();
        if (!title) continue;
        out.push({
            album: s.album?.trim() || undefined,
            artist: s.artistName?.trim() || undefined,
            durationMs:
                typeof s.duration === 'number' && s.duration > 0
                    ? Math.round(s.duration)
                    : undefined,
            title,
        });
        if (out.length >= max) break;
    }
    return out;
}

const inFlightGenreKeys = new Set<string>();
const pendingGenreInvalidateTimers = new Map<string, number>();
const BATCH_VISIBLE_GENRE_LIMIT = 20;

type SongGenreInputTarget = Pick<
    Song,
    '_serverId' | 'album' | 'artistName' | 'duration' | 'genres' | 'id' | 'name'
>;

/**
 * Resolves a song's canonical genre via the dedicated `genre-v2` backend resolver
 * (QQ Music + iTunes, independent of External Links toggles) and persists to `track_classifications`.
 */
export async function enrichSongGenreOnDemand(
    song: SongGenreInputTarget | undefined,
): Promise<void> {
    if (!song?.id || !song._serverId || !song.name?.trim()) return;
    if (isOnlineSong(song as Song)) return;
    if (isTrackGenreUpToDate(song._serverId, song.id)) return;
    const resolveGenres = getDesktopBridge()?.hostBridge?.recommendation?.resolveGenres;
    if (!resolveGenres) return;

    const key = `${song._serverId}:${song.id}`;
    if (inFlightGenreKeys.has(key)) return;
    inFlightGenreKeys.add(key);

    try {
        const res = await resolveGenres({
            concurrent: true,
            libraryId: song._serverId,
            tracks: [toGenreResolveTrackInput(song)],
        });
        const primary = res?.items?.[0]?.primaryGenre?.trim();
        if (primary) {
            setOnlineClassificationOptimistic(song._serverId, song.id, primary);
            scheduleGenreQueryInvalidation(song._serverId);
        }
    } catch {
        // Transient error: leave uncached so a later visit or backfill can retry.
    } finally {
        inFlightGenreKeys.delete(key);
    }
}

export function useBatchSongGenreEnrichment(
    songs: Array<null | Song | undefined>,
    enabled = true,
): void {
    const songKey = useMemo(
        () =>
            Array.isArray(songs)
                ? songs
                      .map((s) => (s?.id ? `${s._serverId ?? ''}:${s.id}` : ''))
                      .filter(Boolean)
                      .join(',')
                : '',
        [songs],
    );

    useEffect(() => {
        if (!enabled || !Array.isArray(songs) || songs.length === 0) return undefined;
        const resolveGenres = getDesktopBridge()?.hostBridge?.recommendation?.resolveGenres;
        if (!resolveGenres) return undefined;

        let cancelled = false;
        const candidates = songs
            .filter((s): s is Song =>
                Boolean(
                    s?.id &&
                    s._serverId &&
                    s.name?.trim() &&
                    !isOnlineSong(s) &&
                    !isTrackGenreUpToDate(s._serverId, s.id) &&
                    !inFlightGenreKeys.has(`${s._serverId}:${s.id}`),
                ),
            )
            .slice(0, BATCH_VISIBLE_GENRE_LIMIT);
        if (candidates.length === 0) return undefined;

        const libraryId = candidates[0]._serverId;
        const batch = candidates.filter((s) => s._serverId === libraryId);
        const keys = batch.map((s) => `${libraryId}:${s.id}`);
        for (const k of keys) inFlightGenreKeys.add(k);

        const run = async () => {
            try {
                const res = await resolveGenres({
                    concurrent: false,
                    libraryId,
                    tracks: batch.map(toGenreResolveTrackInput),
                });
                if (cancelled) return;
                let updated = false;
                for (const item of res?.items ?? []) {
                    const primary = item.primaryGenre?.trim();
                    if (item.trackId && primary) {
                        setOnlineClassificationOptimistic(libraryId, item.trackId, primary);
                        updated = true;
                    }
                }
                if (updated) scheduleGenreQueryInvalidation(libraryId);
            } catch {
                // Ignore transient errors; background backfill will pick up remaining tracks.
            } finally {
                for (const k of keys) inFlightGenreKeys.delete(k);
            }
        };
        void run();
        return () => {
            cancelled = true;
        };
    }, [enabled, songKey, songs]);
}

export function useEnrichedAlbum(album: Album | null | undefined, hasImageError = false) {
    const missingFields = useMemo(() => {
        if (!album) return [];
        const fields: string[] = [];
        const hasImage = Boolean(album.imageUrl || album.imageId) && !hasImageError;
        if (!hasImage) fields.push('imageUrl');
        if (!album.releaseYear || album.releaseYear <= 0) fields.push('year');
        if (!album.songCount || album.songCount <= 0) fields.push('trackCount');
        if (!album.comment) fields.push('description');
        if (!album.recordLabels || album.recordLabels.length === 0) fields.push('recordLabel');
        const songMissingTrack = album.songs?.some((s) => !s.trackNumber || s.trackNumber <= 0);
        if (songMissingTrack && !fields.includes('trackCount')) {
            fields.push('trackNumbers');
        }
        return fields;
    }, [album, hasImageError]);

    const sampleSongs = useMemo(() => toSongAnchorHints(album?.songs, 2), [album?.songs]);
    const primaryArtist =
        album?.albumArtists?.[0]?.name?.trim() || album?.albumArtistName?.trim() || undefined;
    const isNumericPlaceholder = /^\d{4,}$/.test((album?.name ?? '').trim());
    const shouldFetch = Boolean(
        album &&
        !isNumericPlaceholder &&
        (!isUnknownAlbumName(album.name) || sampleSongs.length > 0),
    );
    const { query } = useEnrichmentQuery({
        artist: primaryArtist,
        enabled: shouldFetch,
        entityType: 'album',
        missingFields,
        name: album?.name,
        sampleSongs,
    });
    const imageUrl = wrapEnrichedImageUrl(
        query.data?.imageUrl,
        `meta:v4:album:${(primaryArtist ?? '').toLowerCase()}:${(album?.name ?? '').trim().toLowerCase()}`,
        'high',
        ENRICHED_DETAIL_SIZE,
    );
    return { data: query.data ?? null, imageUrl, isLoading: query.isLoading };
}

export function useEnrichedArtist(
    artist: AlbumArtist | Artist | null | undefined,
    hasImageError = false,
    sampleSongs?: SongAnchorHint[],
    sampleSongsReady = true,
) {
    const hasManualUpload = Boolean((artist as null | { uploadedImage?: boolean })?.uploadedImage);
    const missingFields = useMemo(() => {
        if (!artist) return [];
        const fields: string[] = [];
        const hasImage = Boolean(artist.imageUrl || artist.imageId) && !hasImageError;
        // Prioritize external platform artist photos unless the user manually uploaded one.
        if (!hasManualUpload || !hasImage) fields.push('imageUrl');
        if (!artist.biography) fields.push('description');
        return fields;
    }, [artist, hasImageError, hasManualUpload]);

    const cleanName = artist?.name?.trim() || undefined;
    const { query } = useEnrichmentQuery({
        enabled: Boolean(artist) && sampleSongsReady,
        entityType: 'artist',
        missingFields,
        name: cleanName,
        sampleSongs,
    });
    const imageUrl = wrapEnrichedImageUrl(
        query.data?.imageUrl,
        `meta:v4:artist:${(cleanName ?? '').toLowerCase()}`,
        'high',
        ENRICHED_DETAIL_SIZE,
    );
    return { data: query.data ?? null, imageUrl, isLoading: query.isLoading };
}

export function useEnrichedArtistAvatar(artistName: string | undefined, shouldFetch: boolean) {
    const cleanName = artistName?.trim() || undefined;
    const { query } = useEnrichmentQuery({
        enabled: shouldFetch && Boolean(cleanName),
        entityType: 'artist',
        missingFields: ['imageUrl'],
        name: cleanName,
    });
    const avatarUrl = wrapEnrichedImageUrl(
        query.data?.imageUrl,
        `meta:v4:artist:${(cleanName ?? '').toLowerCase()}`,
        'normal',
        ENRICHED_THUMBNAIL_SIZE,
    );
    return { avatarUrl, data: query.data, isLoading: query.isLoading };
}

export function useEnrichedEntityImage({
    artistName,
    durationMs,
    enabled = true,
    hasPrimaryError = false,
    hasPrimaryImage = false,
    itemType,
    name,
    priority = 'normal',
    uploadedImage = false,
}: EnrichedEntityImageOptions): {
    enrichedImageUrl: string | undefined;
    isExternalFirst: boolean;
} {
    const isArtist = itemType === LibraryItem.ALBUM_ARTIST || itemType === LibraryItem.ARTIST;
    const isAlbum = itemType === LibraryItem.ALBUM;
    const isSong = itemType === LibraryItem.SONG;
    const entityType: 'album' | 'artist' | 'song' = isArtist
        ? 'artist'
        : isAlbum
          ? 'album'
          : 'song';

    const cleanName = (name ?? '').trim();
    const primaryArtist = isArtist ? undefined : artistName?.trim() || undefined;
    const cleanDurationMs =
        isSong && typeof durationMs === 'number' && durationMs > 0
            ? Math.round(durationMs)
            : undefined;
    const isExternalFirst = isArtist && !uploadedImage;
    const shouldQuery =
        enabled &&
        (isArtist
            ? Boolean(cleanName) && (!uploadedImage || hasPrimaryError || !hasPrimaryImage)
            : (isAlbum || isSong) && Boolean(cleanName) && (!hasPrimaryImage || hasPrimaryError));

    const { query } = useEnrichmentQuery({
        artist: primaryArtist,
        durationMs: cleanDurationMs,
        enabled: shouldQuery,
        entityType,
        missingFields: ['imageUrl'],
        name: cleanName,
    });
    const cacheKey = isArtist
        ? `meta:v4:artist:${cleanName.toLowerCase()}`
        : `meta:v4:${entityType}:${(primaryArtist ?? '').toLowerCase()}:${cleanName.toLowerCase()}`;
    const enrichedImageUrl = wrapEnrichedImageUrl(
        query.data?.imageUrl,
        cacheKey,
        priority,
        ENRICHED_THUMBNAIL_SIZE,
    );

    return {
        enrichedImageUrl,
        isExternalFirst,
    };
}

export function useEnrichedSong(song: null | Song | undefined, hasImageError = false) {
    const missingFields = useMemo(() => {
        if (!song) return [];
        const fields: string[] = [];
        const hasImage = Boolean(song.imageUrl || song.imageId) && !hasImageError;
        if (!hasImage) fields.push('imageUrl');
        if (!song.releaseYear || song.releaseYear <= 0) fields.push('year');
        if (!song.trackNumber || song.trackNumber <= 0) fields.push('trackNumber');
        return fields;
    }, [song, hasImageError]);

    const artistHint = song?.artistName?.trim() || song?.artists?.[0]?.name?.trim() || undefined;
    const durationMs =
        typeof song?.duration === 'number' && song.duration > 0
            ? Math.round(song.duration)
            : undefined;
    const albumHint = song?.album?.trim() || undefined;
    const { query } = useEnrichmentQuery({
        album: albumHint,
        artist: artistHint,
        durationMs,
        enabled: Boolean(song),
        entityType: 'song',
        missingFields,
        name: song?.name,
    });
    const imageUrl = wrapEnrichedImageUrl(
        query.data?.imageUrl,
        `meta:v4:song:${(artistHint ?? '').toLowerCase()}:${(song?.name ?? '').trim().toLowerCase()}`,
        'high',
        ENRICHED_DETAIL_SIZE,
    );
    return { data: query.data ?? null, imageUrl, isLoading: query.isLoading };
}

function sampleSongsKey(sampleSongs?: SongAnchorHint[]): string {
    if (!sampleSongs || sampleSongs.length === 0) return '';
    return sampleSongs
        .map((s) => `${s.title.trim().toLowerCase()}@${Math.round((s.durationMs ?? 0) / 1000)}`)
        .join('|');
}

function scheduleGenreQueryInvalidation(libraryId: string): void {
    if (pendingGenreInvalidateTimers.has(libraryId)) return;
    const timer = window.setTimeout(() => {
        pendingGenreInvalidateTimers.delete(libraryId);
        void appQueryClient.invalidateQueries({
            queryKey: ['recommendation', 'genres', libraryId],
        });
        void appQueryClient.invalidateQueries({ queryKey: queryKeys.genres.list(libraryId) });
        void appQueryClient.invalidateQueries({ queryKey: queryKeys.genres.count(libraryId) });
    }, 600);
    pendingGenreInvalidateTimers.set(libraryId, timer);
}

function toGenreResolveTrackInput(song: SongGenreInputTarget) {
    const embeddedGenres = (song.genres ?? [])
        .map((g) => g.name?.trim() || g.id?.trim() || '')
        .filter(Boolean);
    return {
        album: song.album?.trim() || null,
        artist: song.artistName?.trim() || null,
        durationMs:
            typeof song.duration === 'number' && song.duration > 0
                ? Math.round(song.duration)
                : null,
        embeddedGenres,
        title: song.name,
        trackId: song.id,
    };
}

function useEnrichmentConfig() {
    const links = useExternalLinks();
    const lastfmApiKey = useLastfmApiKey();
    const platformsKey = getEnabledEnrichmentPlatforms(links).join(',');
    const platforms = useMemo(() => (platformsKey ? platformsKey.split(',') : []), [platformsKey]);
    const available = Boolean(getDesktopBridge()?.hostBridge?.metadata) && platforms.length > 0;
    return useMemo(
        () => ({ available, lastfmApiKey, platforms }),
        [available, lastfmApiKey, platforms],
    );
}

function useEnrichmentQuery({
    album,
    artist,
    durationMs,
    enabled,
    entityType,
    missingFields,
    name,
    sampleSongs,
}: EnrichmentQueryOptions) {
    const queryClient = useQueryClient();
    const { available, lastfmApiKey, platforms } = useEnrichmentConfig();
    const cleanName = (name ?? '').trim();
    const cleanArtist = (artist ?? '').trim() || undefined;
    const cleanAlbum = (album ?? '').trim() || undefined;
    const cleanDurationMs =
        typeof durationMs === 'number' && durationMs > 0 ? Math.round(durationMs) : undefined;
    const platformsKey = platforms.join(',');
    const samplesKey = sampleSongsKey(sampleSongs);
    const canRun = available && enabled && Boolean(cleanName) && missingFields.length > 0;

    const query = useQuery<EnrichedMetadata | null>({
        enabled: canRun,
        placeholderData:
            entityType === 'artist' && samplesKey !== ''
                ? () =>
                      queryClient.getQueryData<EnrichedMetadata | null>([
                          'metadata-enrich',
                          'artist',
                          cleanName,
                          '',
                          0,
                          '',
                          platformsKey,
                      ]) ?? undefined
                : undefined,
        queryFn: ({ signal }) =>
            fetchEnrichedMetadata(
                {
                    album: cleanAlbum,
                    artist: cleanArtist,
                    durationMs: cleanDurationMs,
                    enabledPlatforms: platforms,
                    entityType,
                    lastfmApiKey: lastfmApiKey || undefined,
                    missingFields,
                    name: cleanName,
                    sampleSongs: sampleSongs && sampleSongs.length > 0 ? sampleSongs : undefined,
                },
                { signal },
            ),
        queryKey: [
            'metadata-enrich',
            entityType,
            cleanName,
            cleanArtist ?? '',
            cleanDurationMs ?? 0,
            samplesKey,
            platformsKey,
        ],
        retry: false,
        staleTime: STALE_MS,
    });

    return { query };
}
