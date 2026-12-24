import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';

import {
    fetchEnrichedMetadata,
    getEnabledEnrichmentPlatforms,
    wrapEnrichedImageUrl,
} from './metadata-enrichment-service';
import {
    getCachedSongGenres,
    hydrateCachedGenres,
    isLocalGenreBackfilled,
    isLocalSongEligibleForGenreBackfill,
    markLocalGenreBackfilled,
    scheduleBatchSongGenreEnrichment,
    setCachedSongGenres,
    unmarkLocalGenreBackfilled,
} from './song-genre-cache';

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

export function useBatchSongGenreEnrichment(songs: Song[], enabled = true): void {
    const links = useExternalLinks();
    const lastfmApiKey = useLastfmApiKey();
    const enabledPlatforms = useMemo(() => getEnabledEnrichmentPlatforms(links), [links]);
    const validSongs = useMemo(
        () =>
            songs.filter((item): item is Song =>
                Boolean(item && typeof item === 'object' && item.id && item.name),
            ),
        [songs],
    );
    const batchKey = useMemo(
        () => validSongs.map((s) => `${s._serverId}:${s.id}:${s.genres?.length ?? 0}`).join('|'),
        [validSongs],
    );

    useEffect(() => {
        if (!enabled || enabledPlatforms.length === 0 || validSongs.length === 0) {
            return;
        }
        const controller = new AbortController();
        void (async () => {
            await hydrateCachedGenres(validSongs, enabledPlatforms);
            if (controller.signal.aborted) {
                return;
            }
            await scheduleBatchSongGenreEnrichment(validSongs, {
                enabledPlatforms,
                lastfmApiKey: lastfmApiKey || undefined,
                signal: controller.signal,
            });
        })();
        return () => {
            controller.abort();
        };
    }, [batchKey, enabled, enabledPlatforms, lastfmApiKey, validSongs]);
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
        if (!album.genres || album.genres.length === 0) fields.push('genres');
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
        if (!artist.genres || artist.genres.length === 0) fields.push('genres');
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
    const cachedGenres = getCachedSongGenres(song);
    const missingFields = useMemo(() => {
        if (!song) return [];
        const fields: string[] = [];
        const hasImage = Boolean(song.imageUrl || song.imageId) && !hasImageError;
        if (!hasImage) fields.push('imageUrl');
        if (!song.releaseYear || song.releaseYear <= 0) fields.push('year');
        if (!song.trackNumber || song.trackNumber <= 0) fields.push('trackNumber');
        const hasGenres = Boolean(song.genres && song.genres.length > 0) || cachedGenres.length > 0;
        if (!hasGenres) fields.push('genres');
        return fields;
    }, [cachedGenres.length, song, hasImageError]);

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

    // Publish enriched genres to shared reactive cache and backfill only missing local SQLite genres.
    useEffect(() => {
        const genres = query.data?.genres;
        if (!song || !genres || genres.length === 0) {
            return;
        }
        setCachedSongGenres(song, genres);

        const localLibrary = getDesktopBridge()?.hostBridge?.localLibrary;
        if (
            !localLibrary?.query ||
            !isLocalSongEligibleForGenreBackfill(song) ||
            isLocalGenreBackfilled(song._serverId, song.id)
        ) {
            return;
        }
        markLocalGenreBackfilled(song._serverId, song.id);
        void localLibrary
            .query(song._serverId, 'backfillGenres', {
                genres,
                trackId: song.id,
            })
            .catch(() => {
                unmarkLocalGenreBackfilled(song._serverId, song.id);
            });
    }, [query.data?.genres, song]);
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
