import type {
    StreamingAlbumDetailResponse,
    StreamingArtistDetailResponse,
    StreamingPlatform,
} from '/@/shared/backend/streaming';

import { queryOptions } from '@tanstack/react-query';

import {
    mergeRelatedArtists,
    mergeSongs,
    parseOnlineAlbumId,
    parseOnlineArtistId,
    streamingAlbumToAlbum,
    streamingArtistToAlbumArtist,
} from './merge-streaming';

import { getDesktopBridge } from '/@/renderer/platform/runtime';
import {
    Album,
    AlbumArtist,
    Genre,
    LibraryItem,
    ServerType,
    Song,
} from '/@/shared/types/domain-types';

const ONLINE_STALE_TIME = 1000 * 60 * 5;
const ONLINE_GC_TIME = 1000 * 60 * 15;

export interface OnlineArtistDetailBundle {
    albums: Album[];
    artist: AlbumArtist;
    platformAlbumCount?: null | number;
    platformIds: Record<string, string>;
    platformSongCount?: null | number;
    relatedArtists: AlbumArtist[];
    topSongs: Song[];
}

export function createFallbackAlbum(routeId: string, initialAlbum?: Album): Album {
    const parsed = parseOnlineAlbumId(routeId);
    const platform = parsed?.platform ?? 'wy';
    const epoch = new Date(0).toISOString();
    return (
        initialAlbum ?? {
            _itemType: LibraryItem.ALBUM,
            _serverId: `online:${platform}`,
            _serverType: ServerType.LOCAL,
            albumArtistName: '',
            albumArtists: [],
            artists: [],
            blurHash: null,
            comment: null,
            createdAt: epoch,
            discs: null,
            dominantColor: null,
            duration: null,
            explicitStatus: null,
            gain: null,
            genres: [],
            id: routeId,
            imageId: null,
            imageUrl: null,
            isCompilation: false,
            lastPlayedAt: null,
            mbzId: null,
            mbzReleaseGroupId: null,
            missing: false,
            name: parsed?.name || (isBareNumericId(parsed?.albumId) ? '' : parsed?.albumId || ''),
            originalDate: null,
            originalYear: null,
            participants: null,
            peak: null,
            playCount: null,
            ratedAt: null,
            recordLabels: [],
            releaseDate: null,
            releaseType: 'album',
            releaseTypes: ['album'],
            releaseYear: null,
            size: null,
            songCount: null,
            songs: [],
            sortName:
                parsed?.name || (isBareNumericId(parsed?.albumId) ? '' : parsed?.albumId || ''),
            starredAt: null,
            tags: null,
            thumbHash: null,
            trackYearRange: null,
            updatedAt: epoch,
            userFavorite: false,
            userRating: null,
            version: null,
        }
    );
}

export function createFallbackArtist(
    routeId: string,
    initialArtist?: AlbumArtist,
    nameHint?: string,
): AlbumArtist {
    const parsed = parseOnlineArtistId(routeId);
    const platform = parsed?.platform ?? 'wy';
    const name = initialArtist?.name || nameHint || parsed?.name || parsed?.artistId || 'Unknown';
    return {
        _itemType: LibraryItem.ALBUM_ARTIST,
        _serverId: `online:${platform}`,
        _serverType: ServerType.LOCAL,
        albumCount: initialArtist?.albumCount ?? null,
        biography: initialArtist?.biography ?? null,
        blurHash: null,
        dominantColor: null,
        duration: null,
        genres: initialArtist?.genres ?? [],
        id: routeId,
        imageId: null,
        imageUrl: initialArtist?.imageUrl ?? null,
        lastPlayedAt: null,
        mbz: null,
        missing: false,
        name,
        playCount: null,
        ratedAt: null,
        similarArtists: null,
        songCount: initialArtist?.songCount ?? null,
        starredAt: null,
        thumbHash: null,
        userFavorite: false,
        userRating: null,
    };
}

export function createFallbackArtistBundle(
    routeId: string,
    initialArtist?: AlbumArtist,
    nameHint?: string,
): OnlineArtistDetailBundle {
    return {
        albums: [],
        artist: createFallbackArtist(routeId, initialArtist, nameHint),
        platformIds: {},
        relatedArtists: [],
        topSongs: [],
    };
}

function isBareNumericId(raw?: null | string): boolean {
    const trimmed = raw?.trim() ?? '';
    return /^\d{4,}$/.test(trimmed);
}

function mapArtistDetailResponse(
    routeId: string,
    response: StreamingArtistDetailResponse,
    initialArtist?: AlbumArtist,
): OnlineArtistDetailBundle {
    const serverId = `online:${response.artist.platform}`;
    const genres: Genre[] = (response.genres ?? [])
        .map((name) => name.trim())
        .filter(Boolean)
        .map((name) => ({
            _itemType: LibraryItem.GENRE,
            _serverId: serverId,
            _serverType: ServerType.LOCAL,
            albumCount: null,
            id: '',
            imageId: null,
            imageUrl: null,
            name,
            songCount: null,
        }));

    const albums = (response.albums ?? []).map((album) => streamingAlbumToAlbum(album));
    const topSongs = mergeSongs([], response.topSongs ?? [], undefined, 50);
    const totalDuration = topSongs.reduce((acc, song) => acc + (song.duration || 0), 0);
    const related = mergeRelatedArtists(
        [],
        response.relatedArtists ?? [],
        serverId,
        ServerType.LOCAL,
        response.artist.name,
        16,
    );

    const mappedArtist = streamingArtistToAlbumArtist(response.artist, {
        albumCount: response.albumCount ?? albums.length,
        biography: response.description ?? initialArtist?.biography ?? null,
        duration: totalDuration > 0 ? totalDuration : null,
        genres: genres.length > 0 ? genres : (initialArtist?.genres ?? []),
        id: routeId,
        imageUrl: response.artist.imageUrl ? undefined : (initialArtist?.imageUrl ?? null),
        songCount: response.songCount ?? topSongs.length,
    });

    if (!mappedArtist.imageUrl && initialArtist?.imageUrl) {
        mappedArtist.imageUrl = initialArtist.imageUrl;
    }

    return {
        albums,
        artist: mappedArtist,
        platformAlbumCount: response.platformAlbumCount ?? null,
        platformIds: response.platformIds ?? {},
        platformSongCount: response.platformSongCount ?? null,
        relatedArtists: related,
        topSongs,
    };
}

export const onlineStreamingQueries = {
    albumDetail: ({
        initialAlbum,
        lastfmApiKey,
        platforms,
        routeId,
    }: {
        initialAlbum?: Album;
        lastfmApiKey?: string;
        platforms: StreamingPlatform[];
        routeId: string;
    }) => {
        const parsed = parseOnlineAlbumId(routeId);
        const artistHint =
            initialAlbum?.albumArtists?.[0]?.name || initialAlbum?.albumArtistName || undefined;
        const nameHint = initialAlbum?.name || parsed?.name || undefined;
        const platform = parsed?.platform ?? 'wy';

        return queryOptions<Album>({
            gcTime: ONLINE_GC_TIME,
            queryFn: async () => {
                const streaming = getDesktopBridge()?.hostBridge?.streaming;
                if (!streaming || !parsed?.albumId) {
                    return createFallbackAlbum(routeId, initialAlbum);
                }

                const response: StreamingAlbumDetailResponse = await streaming.albumDetail({
                    albumId: parsed.albumId,
                    artist: artistHint,
                    lastfmApiKey: lastfmApiKey || undefined,
                    name: nameHint,
                    platform,
                    platforms,
                });

                const mapped = streamingAlbumToAlbum(response.album, response.songs);
                const fallback = createFallbackAlbum(routeId, initialAlbum);

                return {
                    ...fallback,
                    ...mapped,
                    albumArtistName: mapped.albumArtistName || fallback.albumArtistName,
                    albumArtists: mapped.albumArtists.length
                        ? mapped.albumArtists
                        : fallback.albumArtists,
                    artists: mapped.artists.length ? mapped.artists : fallback.artists,
                    id: routeId,
                    imageUrl: mapped.imageUrl || fallback.imageUrl,
                    name: mapped.name || fallback.name,
                };
            },
            queryKey: [
                'streaming',
                'albumDetail',
                routeId,
                nameHint ?? '',
                artistHint ?? '',
                platforms.join(','),
                Boolean(lastfmApiKey),
            ],
            retry: false,
            staleTime: ONLINE_STALE_TIME,
        });
    },

    artistAlbums: ({
        initialArtist,
        limit = 50,
        nameHint,
        platforms,
        routeId,
    }: {
        initialArtist?: AlbumArtist;
        limit?: number;
        nameHint?: string;
        platforms: StreamingPlatform[];
        routeId: string;
    }) => {
        const parsed = parseOnlineArtistId(routeId);
        const resolvedName = (initialArtist?.name || nameHint || parsed?.name || '').trim();

        return queryOptions<Album[]>({
            gcTime: ONLINE_GC_TIME,
            queryFn: async () => {
                const streaming = getDesktopBridge()?.hostBridge?.streaming;
                if (!streaming || (!resolvedName && !parsed?.artistId)) {
                    return [];
                }
                const res = await streaming.artistAlbums({
                    artistId: parsed?.artistId,
                    limit,
                    name: resolvedName,
                    platform: parsed?.platform,
                    platforms,
                });
                return (res.items ?? []).map((album) => streamingAlbumToAlbum(album));
            },
            queryKey: [
                'streaming',
                'artistAlbums',
                routeId,
                resolvedName.toLowerCase(),
                platforms.join(','),
                limit,
            ],
            retry: false,
            staleTime: ONLINE_STALE_TIME,
        });
    },

    artistDetail: ({
        initialArtist,
        lastfmApiKey,
        limit = 50,
        nameHint,
        platforms,
        routeId,
    }: {
        initialArtist?: AlbumArtist;
        lastfmApiKey?: string;
        limit?: number;
        nameHint?: string;
        platforms: StreamingPlatform[];
        routeId: string;
    }) => {
        const parsed = parseOnlineArtistId(routeId);
        const resolvedName = (initialArtist?.name || nameHint || parsed?.name || '').trim();

        return queryOptions<OnlineArtistDetailBundle>({
            gcTime: ONLINE_GC_TIME,
            queryFn: async () => {
                const streaming = getDesktopBridge()?.hostBridge?.streaming;
                if (!streaming || (!resolvedName && !parsed?.artistId)) {
                    return createFallbackArtistBundle(routeId, initialArtist, resolvedName);
                }

                const response = await streaming.artistDetail({
                    artistId: parsed?.artistId,
                    lastfmApiKey: lastfmApiKey || undefined,
                    limit,
                    name: resolvedName,
                    platform: parsed?.platform,
                    platforms,
                });
                return mapArtistDetailResponse(routeId, response, initialArtist);
            },
            queryKey: [
                'streaming',
                'artistDetail',
                routeId,
                resolvedName.toLowerCase(),
                platforms.join(','),
                Boolean(lastfmApiKey),
                limit,
            ],
            retry: false,
            staleTime: ONLINE_STALE_TIME,
        });
    },
};
