import type { ItemControls } from '/@/renderer/components/item-list/types';
import type {
    EnrichedMetadata,
    StreamingBridge,
    StreamingPlatform,
    StreamingTrack,
} from '/@/shared/backend/streaming';

import { playSongFromItemListControl } from '/@/renderer/components/item-list/helpers/play-row-from-list';
import {
    mergeSongs,
    normalizeMatchKey,
    parseOnlineSongId,
    songDedupeKey,
} from '/@/renderer/features/artists/api/merge-streaming';
import { fetchEnrichedMetadata } from '/@/renderer/features/metadata-enrichment/metadata-enrichment-service';
import { isOnlineSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import { Genre, LibraryItem, RelatedArtist, ServerType, Song } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';
import { normalizeCanonicalGenre } from '/@/shared/utils/canonical-genre';
import { buildLocalCoverCacheUrl } from '/@/shared/utils/cover-cache-url';

export const MAX_SPARSE_REPAIR_COUNT = 10;
const ENRICH_MISSING_FIELDS = [
    'imageUrl',
    'albumName',
    'artists',
    'year',
    'genres',
    'trackNumber',
    'releaseDate',
    'description',
];

export type RuntimeInfo = Parameters<typeof buildLocalCoverCacheUrl>[2];

export function buildArtistsFromNames(
    names: string[],
    platform: StreamingPlatform,
    artistIds: string[] | undefined,
    coverUrl: null | string,
): RelatedArtist[] {
    return names
        .filter((name) => name.trim().length > 0)
        .map((name, index) => {
            const rawId = artistIds?.[index]?.trim();
            const id = rawId
                ? `online:${platform}:artist:${encodeURIComponent(rawId)}`
                : `online:${platform}:artist:${index}:${encodeURIComponent(name)}`;
            return {
                id,
                imageId: null,
                imageUrl: coverUrl,
                name,
                userFavorite: false,
                userRating: null,
            };
        });
}

export function buildBaseTableData({
    count,
    librarySongs,
    online,
    parsedOnline,
    runtimeInfo,
    song,
    streamingItems,
}: {
    count?: number;
    librarySongs?: Song[];
    online: boolean;
    parsedOnline: null | { platform: StreamingPlatform; trackId: string };
    runtimeInfo: RuntimeInfo;
    song: Song;
    streamingItems?: StreamingTrack[];
}): Song[] {
    const filtered = filterSeedTrack(song, parsedOnline, streamingItems ?? []);
    const trackMap = new Map(filtered.map((track) => [getStreamingTrackSongId(track), track]));
    const targetLimit = count ?? 30;
    const normalizedLibrary = (librarySongs ?? []).map(normalizeSongArtistDisplay);
    const merged = online
        ? mergeSongs([], filtered, undefined, targetLimit)
              .concat(
                  normalizedLibrary.filter((libSong) => {
                      const key = songDedupeKey(
                          libSong.name,
                          libSong.artistName || libSong.artists?.[0]?.name,
                      );
                      return (
                          !key ||
                          !filtered.some(
                              (track) => songDedupeKey(track.title, track.artists[0]) === key,
                          )
                      );
                  }),
              )
              .slice(0, targetLimit)
        : mergeSongs(normalizedLibrary, filtered, undefined, targetLimit);
    return merged.map((item) => {
        const track = trackMap.get(item.id);
        return track ? hydrateSongFromStreamingTrack(item, track, runtimeInfo) : item;
    });
}

export function buildGenresFromNames(
    names: string[] | undefined,
    serverId: string,
    serverType: ServerType,
): Genre[] {
    if (!names?.length) return [];
    const seen = new Set<string>();
    const out: Genre[] = [];
    for (const raw of names) {
        const name = normalizeCanonicalGenre(raw);
        if (!name || seen.has(name.toLowerCase())) continue;
        seen.add(name.toLowerCase());
        out.push({
            _itemType: LibraryItem.GENRE,
            _serverId: serverId,
            _serverType: serverType,
            albumCount: null,
            id: name,
            imageId: null,
            imageUrl: null,
            name,
            songCount: null,
        });
    }
    return out;
}

export function buildSimilarTableControls(
    player: Parameters<typeof playSongFromItemListControl>[0]['player'],
    tableData: Song[],
): Partial<ItemControls> {
    return {
        onDoubleClick: ({ index, internalState, item, meta }) => {
            if (!item) return;
            const songItem = item as Song;
            const playType = (meta?.playType as Play) || Play.NOW;
            if (meta?.singleSongOnly === true) {
                player.addToQueueByData([songItem], playType, songItem.id);
                return;
            }
            const source = tableData.length
                ? tableData
                : ((internalState?.getData() as Song[] | undefined) ?? []);
            const validSongs = source.filter((entry): entry is Song =>
                Boolean(entry && typeof entry === 'object' && 'id' in entry),
            );
            if (!validSongs.length) {
                player.addToQueueByData([songItem], playType, songItem.id);
                return;
            }
            const resolvedIndex =
                index !== undefined && index >= 0
                    ? index
                    : Math.max(
                          0,
                          validSongs.findIndex((entry) => entry.id === songItem.id),
                      );
            playSongFromItemListControl({
                allItems: validSongs,
                index: resolvedIndex,
                internalState,
                item: songItem,
                meta,
                player,
            });
        },
        onPlay: ({ item, playType }) => {
            if (!item) return;
            const songItem = item as Song;
            player.addToQueueByData([songItem], playType, songItem.id);
        },
    };
}

export function filterSeedTrack(
    song: Song,
    parsedOnline: null | { platform: StreamingPlatform; trackId: string },
    tracks: StreamingTrack[],
): StreamingTrack[] {
    const seedKey = songDedupeKey(song.name, song.artistName || song.artists?.[0]?.name);
    return tracks.filter((track) => {
        if (
            parsedOnline &&
            track.platform === parsedOnline.platform &&
            track.id === parsedOnline.trackId
        ) {
            return false;
        }
        const trackKey = seedKey ? songDedupeKey(track.title, track.artists[0]) : '';
        return !seedKey || !trackKey || trackKey !== seedKey;
    });
}

export function getStreamingTrackSongId(track: StreamingTrack): string {
    return track.platform === 'bili' ? `bili:${track.id}` : `online:${track.platform}:${track.id}`;
}

export function hydrateSongFromStreamingTrack(
    song: Song,
    track: StreamingTrack,
    runtimeInfo: RuntimeInfo,
): Song {
    const cover = song.imageUrl ?? track.coverUrl;
    const artists = normalizeRelatedArtists(
        song.artists,
        track.artists,
        track.platform,
        track.artistIds,
        cover,
    );
    const albumArtists = song.albumArtists.length
        ? normalizeRelatedArtists(
              song.albumArtists,
              track.artists,
              track.platform,
              track.artistIds,
              cover,
          )
        : artists;
    return {
        ...song,
        album: song.album || track.album || (track.platform === 'bili' ? 'Bilibili' : ''),
        albumArtists,
        albumId:
            song.albumId ||
            (track.albumId
                ? `online:${track.platform}:album:${encodeURIComponent(track.albumId)}`
                : ''),
        artistName:
            normalizeSongArtistDisplay(song).artistName ||
            splitArtistNames(track.artists).join(' · '),
        artists,
        comment: song.comment ?? track.description ?? null,
        duration:
            song.duration > 0
                ? song.duration
                : track.durationMs && track.durationMs > 0
                  ? track.durationMs
                  : 0,
        genres: song.genres.length
            ? song.genres.map((genre) => (genre.id ? genre : { ...genre, id: genre.name }))
            : buildGenresFromNames(track.genres, song._serverId, song._serverType),
        imageUrl:
            song.imageUrl ??
            (track.coverUrl
                ? buildLocalCoverCacheUrl(
                      track.coverUrl,
                      `stream:${track.platform}:${track.id}`,
                      runtimeInfo,
                      'normal',
                  )
                : null),
        originalYear: song.originalYear ?? track.year ?? null,
        releaseDate: song.releaseDate ?? track.releaseDate ?? null,
        releaseYear: song.releaseYear ?? track.year ?? null,
        trackNumber:
            song.trackNumber && song.trackNumber > 0 ? song.trackNumber : (track.trackNumber ?? 1),
        year: song.year ?? track.year ?? null,
    };
}

export function isOnlineSeedSong(song: Song): boolean {
    return isOnlineSong(song) || song.id.startsWith('online:') || song.id.startsWith('bili:');
}

export function isSparseOnlineSong(song: Song): boolean {
    return (
        isOnlineSeedSong(song) &&
        (song.duration <= 0 || !song.album || !song.artistName || !song.imageUrl)
    );
}

export function mergeRepairedSongs(
    baseSongs: Song[],
    repairedMetadata?: Map<string, Partial<Song>>,
): Song[] {
    if (!repairedMetadata?.size) return baseSongs;
    return baseSongs.map((item) => {
        const patch = repairedMetadata.get(item.id);
        return patch ? { ...item, ...patch } : item;
    });
}

export function normalizeSongArtistDisplay(song: Song): Song {
    const rawName = song.artistName ?? '';
    if (!rawName.includes(';')) return song;
    const parts = splitArtistNames([rawName]);
    return parts.length ? { ...song, artistName: parts.join(' · ') } : song;
}

export async function repairSingleSparseSong(
    item: Song,
    platforms: StreamingPlatform[],
    streaming: StreamingBridge | undefined,
    runtimeInfo: RuntimeInfo,
    signal?: AbortSignal,
): Promise<Partial<Song>> {
    const targetPlatform = resolveOnlineSeed(item)?.platform;
    let patch: Partial<Song> = {};
    if (item.duration <= 0 && streaming?.search) {
        const searchRes = await streaming
            .search({
                limit: 5,
                musicOnly: targetPlatform !== 'bili',
                platform: targetPlatform ?? 'all',
                platforms: targetPlatform ? [targetPlatform] : platforms,
                query: [item.name, item.artistName].filter(Boolean).join(' '),
            })
            .catch(() => null);
        const match = searchRes?.items ? pickBestSearchMatch(item, searchRes.items) : undefined;
        if (match) patch = patchFromSearchMatch(item, match, runtimeInfo);
    }
    const enrichPlatforms = platforms.length
        ? platforms
        : targetPlatform && targetPlatform !== 'bili'
          ? [targetPlatform]
          : (['wy', 'tx'] as StreamingPlatform[]);
    const missingMeta =
        (!item.album && !patch.album) ||
        (!item.artistName && !patch.artistName) ||
        (!item.imageUrl && !patch.imageUrl) ||
        item.year == null;
    if (missingMeta && enrichPlatforms.length > 0 && !signal?.aborted) {
        const enriched = await fetchEnrichedMetadata(
            {
                album: (patch.album ?? item.album) || undefined,
                artist: (patch.artistName ?? item.artistName) || undefined,
                durationMs:
                    (patch.duration ?? item.duration) > 0
                        ? Math.round(patch.duration ?? item.duration)
                        : undefined,
                enabledPlatforms: enrichPlatforms,
                entityType: 'song',
                missingFields: ENRICH_MISSING_FIELDS,
                name: item.name,
            },
            { signal },
        ).catch(() => null);
        if (enriched) {
            patchFromEnrichedMetadata(item, patch, enriched, targetPlatform ?? 'wy', runtimeInfo);
        }
    }
    return patch;
}

export async function repairSparseSongsBatch(
    sparseSongs: Song[],
    platforms: StreamingPlatform[],
    streaming: StreamingBridge | undefined,
    runtimeInfo: RuntimeInfo,
    signal?: AbortSignal,
): Promise<Map<string, Partial<Song>>> {
    const patches = new Map<string, Partial<Song>>();
    await Promise.all(
        sparseSongs.map(async (item) => {
            const patch = await repairSingleSparseSong(
                item,
                platforms,
                streaming,
                runtimeInfo,
                signal,
            );
            if (Object.keys(patch).length > 0) patches.set(item.id, patch);
        }),
    );
    return patches;
}

export function resolveOnlineSeed(
    song: Song,
): null | { platform: StreamingPlatform; trackId: string } {
    const parsed = parseOnlineSongId(song);
    if (parsed) return parsed;
    if (song.id.startsWith('bili:')) {
        const bvid = song.id.slice('bili:'.length).split(':')[0];
        return bvid ? { platform: 'bili', trackId: bvid } : null;
    }
    if (song.id.startsWith('online:')) {
        const rest = song.id.slice('online:'.length);
        const colonIdx = rest.indexOf(':');
        if (colonIdx > 0) {
            const trackId = rest.slice(colonIdx + 1);
            return trackId
                ? { platform: rest.slice(0, colonIdx) as StreamingPlatform, trackId }
                : null;
        }
    }
    return null;
}

function normalizeRelatedArtists(
    existing: RelatedArtist[],
    trackArtists: string[],
    platform: StreamingPlatform,
    artistIds: string[] | undefined,
    coverUrl: null | string,
): RelatedArtist[] {
    if (existing.length === 0) {
        return buildArtistsFromNames(trackArtists, platform, artistIds, coverUrl);
    }
    return existing.map((artist, index) => {
        const rawId = artistIds?.[index]?.trim();
        const positionalPrefix = `online:${platform}:artist:${index}:`;
        if (rawId && artist.id.startsWith(positionalPrefix)) {
            return { ...artist, id: `online:${platform}:artist:${encodeURIComponent(rawId)}` };
        }
        if (artist.id.startsWith(positionalPrefix)) {
            const tail = artist.id.slice(positionalPrefix.length);
            if (/[/?#]/.test(tail)) {
                return {
                    ...artist,
                    id: `${positionalPrefix}${encodeURIComponent(artist.name || tail)}`,
                };
            }
        }
        return artist;
    });
}

function patchFromEnrichedMetadata(
    item: Song,
    patch: Partial<Song>,
    enriched: EnrichedMetadata,
    platform: StreamingPlatform,
    runtimeInfo: RuntimeInfo,
) {
    if (!item.album && !patch.album && enriched.albumName) patch.album = enriched.albumName;
    if (!item.artistName && !patch.artistName && enriched.artists?.length) {
        patch.artistName = enriched.artists.join(' · ');
        patch.artists = buildArtistsFromNames(
            enriched.artists,
            platform,
            undefined,
            item.imageUrl ?? patch.imageUrl ?? enriched.imageUrl,
        );
    }
    if (!item.imageUrl && !patch.imageUrl && enriched.imageUrl) {
        patch.imageUrl = buildLocalCoverCacheUrl(
            enriched.imageUrl,
            `stream:meta:${item.id}`,
            runtimeInfo,
            'normal',
        );
    }
    if (item.year == null && enriched.year != null) {
        patch.year = enriched.year;
        patch.releaseYear = enriched.year;
        patch.originalYear = enriched.year;
    }
    if (!item.genres.length && enriched.genres.length) {
        patch.genres = buildGenresFromNames(enriched.genres, item._serverId, item._serverType);
    }
    if (!item.releaseDate && enriched.releaseDate) patch.releaseDate = enriched.releaseDate;
    if (!item.comment && enriched.description) patch.comment = enriched.description;
    if ((!item.trackNumber || item.trackNumber <= 0) && enriched.trackNumber) {
        patch.trackNumber = enriched.trackNumber;
    }
}

function patchFromSearchMatch(
    item: Song,
    match: StreamingTrack,
    runtimeInfo: RuntimeInfo,
): Partial<Song> {
    const patch: Partial<Song> = {};
    if (match.durationMs && match.durationMs > 0) patch.duration = match.durationMs;
    if (!item.album && match.album) patch.album = match.album;
    if (!item.albumId && match.albumId) {
        patch.albumId = `online:${match.platform}:album:${encodeURIComponent(match.albumId)}`;
    }
    if (!item.artistName && match.artists.length > 0) {
        patch.artistName = match.artists.join(' · ');
        patch.artists = buildArtistsFromNames(
            match.artists,
            match.platform,
            match.artistIds,
            item.imageUrl ?? match.coverUrl,
        );
    }
    if (!item.imageUrl && match.coverUrl) {
        patch.imageUrl = buildLocalCoverCacheUrl(
            match.coverUrl,
            `stream:${match.platform}:${match.id}`,
            runtimeInfo,
            'normal',
        );
    }
    return patch;
}

function pickBestSearchMatch(song: Song, candidates: StreamingTrack[]): StreamingTrack | undefined {
    const targetTitle = normalizeMatchKey(song.name);
    const targetArtist = normalizeMatchKey(song.artistName || song.artists?.[0]?.name);
    return candidates.find((candidate) => {
        if (!candidate.durationMs || candidate.durationMs <= 0) return false;
        const titleMatches = !targetTitle || normalizeMatchKey(candidate.title) === targetTitle;
        const artistMatches =
            !targetArtist ||
            candidate.artists.some((artist) => normalizeMatchKey(artist) === targetArtist);
        return titleMatches && artistMatches;
    });
}

function splitArtistNames(names: string[]): string[] {
    return names
        .flatMap((a) => a.replaceAll(';;', ';').split(/[;；]/))
        .map((a) => a.trim())
        .filter(Boolean);
}
