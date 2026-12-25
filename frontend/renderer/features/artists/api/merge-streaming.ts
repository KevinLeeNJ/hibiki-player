import type {
    StreamingAlbum,
    StreamingArtist,
    StreamingPlatform,
    StreamingTrack,
    UserSourceStatus,
} from '/@/shared/backend/streaming';

import { coreSongTitle, isSameTrack } from '/@/renderer/features/artists/utils/track-match';
import {
    buildOnlineAlbumId,
    buildOnlineArtistId,
    isPlayableOnlineTrack,
    streamingTrackToSong,
} from '/@/renderer/features/search/utils/streaming-track-to-song';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import {
    Album,
    AlbumArtist,
    Genre,
    LibraryItem,
    RelatedArtist,
    ServerType,
    Song,
} from '/@/shared/types/domain-types';
import { buildLocalCoverCacheUrl } from '/@/shared/utils/cover-cache-url';

export { buildOnlineAlbumId, buildOnlineArtistId };

export type OnlinePlatformSource = 'lastfm' | StreamingPlatform;

const DEFAULT_MUSIC_PLATFORMS: StreamingPlatform[] = ['wy', 'tx', 'kw', 'kg', 'mg'];
const VALID_STREAMING_PLATFORMS = new Set<StreamingPlatform>([
    'bili',
    'kg',
    'kw',
    'mg',
    'tx',
    'wy',
]);
const EPOCH_ISO = new Date(0).toISOString();

export function getMusicStreamingPlatforms(
    configured?: StreamingPlatform[],
    enabled = true,
): StreamingPlatform[] {
    if (!enabled) return [];
    const list = (configured ?? []).filter((p) => p !== 'bili');
    return list.length > 0 ? list : DEFAULT_MUSIC_PLATFORMS;
}

export function getOnlinePlatform(
    entity?: null | string | { _serverId?: null | string; id?: null | string },
): null | OnlinePlatformSource {
    const id = typeof entity === 'string' ? entity : entity?.id;
    const serverId = typeof entity === 'string' ? undefined : entity?._serverId;

    if (id) {
        if (id.startsWith('bili:')) {
            return 'bili';
        }
        if (id.startsWith('online:')) {
            if (id.includes(':artist:lastfm:') || id.includes(':artist:lastfm%3A')) {
                return 'lastfm';
            }
            const [, rawPlatform] = id.split(':');
            if (rawPlatform && VALID_STREAMING_PLATFORMS.has(rawPlatform as StreamingPlatform)) {
                return rawPlatform as StreamingPlatform;
            }
        }
    }

    if (serverId?.startsWith('online:')) {
        const rawPlatform = serverId.slice('online:'.length);
        if (VALID_STREAMING_PLATFORMS.has(rawPlatform as StreamingPlatform)) {
            return rawPlatform as StreamingPlatform;
        }
    }

    return null;
}

export function isOnlineAlbumId(id?: null | string): boolean {
    return Boolean(id?.startsWith('online:') && id.includes(':album:'));
}

export function isOnlineArtistId(id?: null | string): boolean {
    return Boolean(id?.startsWith('online:'));
}

export function isOnlineEntityId(id?: null | string): boolean {
    return Boolean(id?.startsWith('online:') || id?.startsWith('bili:'));
}

export function isSameEntityId(a?: null | string, b?: null | string): boolean {
    if (!a || !b) return false;
    if (a === b) return true;
    return safeDecodeURIComponent(a) === b || a === safeDecodeURIComponent(b);
}

export function mergeRelatedArtists(
    libraryArtists: RelatedArtist[],
    streamingArtists: StreamingArtist[],
    serverId: string,
    serverType: ServerType,
    excludeName?: string,
    limit = 16,
): AlbumArtist[] {
    const seen = new Set<string>();
    const excludeKey = normalizeMatchKey(excludeName);
    if (excludeKey) seen.add(excludeKey);
    const out: AlbumArtist[] = [];

    for (const artist of libraryArtists) {
        const key = normalizeMatchKey(artist.name);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push(toAlbumArtist(artist, serverId, serverType));
        if (out.length >= limit) return out;
    }

    for (const artist of streamingArtists) {
        const key = normalizeMatchKey(artist.name);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push(streamingArtistToAlbumArtist(artist));
        if (out.length >= limit) return out;
    }
    return out;
}

export function mergeSongs(
    librarySongs: Song[],
    streamingTracks: StreamingTrack[],
    sourceStatus?: UserSourceStatus,
    limit?: number,
    onlyPlayableOnline = false,
): Song[] {
    const seen = new Set<string>();
    const accepted: Array<{ artistKey: string; durationMs: number; title: string }> = [];
    const runtime = getDesktopBridge()?.runtimeInfo;
    const out: Song[] = [];

    const isDuplicate = (title: string, artist: string | undefined, durationMs: number) => {
        const key = songDedupeKey(title, artist);
        if (key && seen.has(key)) return true;
        const artistKey = normalizeMatchKey(artist?.split(/[·/&,，、]/)[0]);
        return accepted.some((existing) => {
            if (artistKey && existing.artistKey && artistKey !== existing.artistKey) {
                return false;
            }
            return isSameTrack(
                { durationMs: existing.durationMs, title: existing.title },
                { durationMs, title },
            );
        });
    };

    for (const song of librarySongs) {
        const artist = song.artistName || song.artists?.[0]?.name;
        const key = songDedupeKey(song.name, artist);
        if (isDuplicate(song.name, artist, song.duration)) continue;
        if (key) seen.add(key);
        accepted.push({
            artistKey: normalizeMatchKey(artist?.split(/[·/&,，、]/)[0]),
            durationMs: song.duration || 0,
            title: song.name,
        });
        out.push(song);
        if (limit && out.length >= limit) return out;
    }

    for (const track of streamingTracks) {
        if (onlyPlayableOnline && !isPlayableOnlineTrack(track, sourceStatus)) {
            continue;
        }
        const artist = track.artists[0];
        const key = songDedupeKey(track.title, artist);
        if (isDuplicate(track.title, artist, track.durationMs ?? 0)) continue;
        if (key) seen.add(key);
        accepted.push({
            artistKey: normalizeMatchKey(artist?.split(/[·/&,，、]/)[0]),
            durationMs: track.durationMs ?? 0,
            title: track.title,
        });
        const song = streamingTrackToSong(track);
        const imageUrl = track.coverUrl
            ? buildLocalCoverCacheUrl(
                  track.coverUrl,
                  `stream:${track.platform}:${track.id}`,
                  runtime,
                  'normal',
              )
            : song.imageUrl;
        out.push({ ...song, imageUrl });
        if (limit && out.length >= limit) return out;
    }

    return out;
}

export function normalizeMatchKey(raw?: null | string): string {
    if (!raw) return '';
    return raw
        .normalize('NFKC')
        .toLowerCase()
        .replaceAll(/[^\p{L}\p{N}]+/gu, '');
}

export function parseOnlineAlbumId(id?: null | string): null | {
    albumId: string;
    name?: string;
    platform: StreamingPlatform;
} {
    if (!id || !id.startsWith('online:')) {
        return null;
    }
    const parts = id.split(':');
    const platform = parts[1] as StreamingPlatform | undefined;
    if (!platform || !VALID_STREAMING_PLATFORMS.has(platform) || parts[2] !== 'album') {
        return null;
    }
    const rawTail = parts.slice(3).join(':');
    if (!rawTail) {
        return null;
    }
    if (rawTail.startsWith('name:')) {
        const name = safeDecodeURIComponent(rawTail.slice('name:'.length)).trim();
        return name ? { albumId: '', name, platform } : null;
    }
    const albumId = safeDecodeURIComponent(rawTail).trim();
    return albumId ? { albumId, platform } : null;
}

export function parseOnlineArtistId(id?: null | string): null | {
    artistId?: string;
    name?: string;
    platform: StreamingPlatform;
    source?: 'lastfm';
} {
    if (!id || !id.startsWith('online:')) {
        return null;
    }
    const parts = id.split(':');
    const platform = parts[1] as StreamingPlatform | undefined;
    if (!platform || !VALID_STREAMING_PLATFORMS.has(platform) || parts[2] !== 'artist') {
        return null;
    }
    const rest = parts.slice(3);
    if (rest.length === 0) {
        return null;
    }

    const rawTail = rest.join(':');
    const decodedTail = safeDecodeURIComponent(rawTail);

    if (rawTail.startsWith('lastfm:')) {
        const name = safeDecodeURIComponent(rawTail.slice('lastfm:'.length)).trim();
        return { name: name || undefined, platform, source: 'lastfm' };
    }
    if (decodedTail.startsWith('lastfm:')) {
        const name = decodedTail.slice('lastfm:'.length).trim();
        return { name: name || undefined, platform, source: 'lastfm' };
    }
    if (rawTail.startsWith('name:')) {
        const name = safeDecodeURIComponent(rawTail.slice('name:'.length)).trim();
        return { name: name || undefined, platform };
    }
    if (decodedTail.startsWith('name:')) {
        const name = decodedTail.slice('name:'.length).trim();
        return { name: name || undefined, platform };
    }
    if (rest.length >= 2 && /^\d+$/.test(rest[0])) {
        const name = safeDecodeURIComponent(rest.slice(1).join(':')).trim();
        return name ? { name, platform } : null;
    }

    const artistId = decodedTail.trim();
    return artistId ? { artistId, platform } : null;
}

export function parseOnlineSongId(song: Pick<Song, '_serverId' | 'id'>): null | {
    platform: StreamingPlatform;
    trackId: string;
} {
    if (!song._serverId?.startsWith('online:')) return null;
    const platform = song._serverId.slice('online:'.length) as StreamingPlatform;
    if (platform === 'bili') {
        const rest = song.id.startsWith('bili:') ? song.id.slice('bili:'.length) : song.id;
        const bvid = rest.split(':')[0];
        return bvid ? { platform: 'bili', trackId: bvid } : null;
    }
    const prefix = `online:${platform}:`;
    const trackId = song.id.startsWith(prefix) ? song.id.slice(prefix.length) : song.id;
    return trackId ? { platform, trackId } : null;
}

export function songDedupeKey(title?: string, artist?: string): string {
    const cleanTitle = coreSongTitle(title);
    if (!cleanTitle) return '';
    const cleanArtist = normalizeMatchKey(artist?.split(/[·/&,，、]/)[0]);
    return `${cleanTitle}::${cleanArtist}`;
}

export function streamingAlbumToAlbum(album: StreamingAlbum, songs?: StreamingTrack[]): Album {
    const runtime = getDesktopBridge()?.runtimeInfo;
    const serverId = `online:${album.platform}`;
    const albumId =
        buildOnlineAlbumId(album.platform, album.id) ||
        `online:${album.platform}:album:name:${encodeURIComponent(album.name)}`;
    const imageUrl = album.coverUrl
        ? buildLocalCoverCacheUrl(
              album.coverUrl,
              `stream:album:${album.platform}:${album.id}`,
              runtime,
              'normal',
          )
        : null;

    const mappedArtists: RelatedArtist[] = album.artists.map((name, index) => ({
        id: buildOnlineArtistId(album.platform, album.artistIds?.[index], name),
        imageId: null,
        imageUrl: null,
        name,
        userFavorite: false,
        userRating: null,
    }));

    const genres: Genre[] = (album.genres ?? [])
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

    const mappedSongs = songs?.map((track) => {
        const song = streamingTrackToSong(track);
        const songCover = track.coverUrl
            ? buildLocalCoverCacheUrl(
                  track.coverUrl,
                  `stream:${track.platform}:${track.id}`,
                  runtime,
                  'normal',
              )
            : imageUrl;
        return {
            ...song,
            album: song.album || album.name,
            albumId: song.albumId || albumId,
            imageUrl: songCover,
        };
    });

    const computedDuration =
        album.durationMs ??
        (mappedSongs?.length
            ? mappedSongs.reduce((acc, song) => acc + (song.duration || 0), 0)
            : null);

    return {
        _itemType: LibraryItem.ALBUM,
        _serverId: serverId,
        _serverType: ServerType.LOCAL,
        albumArtistName: album.artists.join(' · '),
        albumArtists: mappedArtists,
        artists: mappedArtists,
        blurHash: null,
        comment: album.description ?? null,
        createdAt: EPOCH_ISO,
        discs: null,
        dominantColor: null,
        duration: computedDuration,
        explicitStatus: null,
        gain: null,
        genres,
        id: albumId,
        imageId: null,
        imageUrl,
        isCompilation: album.releaseType?.toLowerCase() === 'compilation' ? true : false,
        lastPlayedAt: null,
        mbzId: null,
        mbzReleaseGroupId: null,
        missing: false,
        name: album.name,
        originalDate: null,
        originalYear: album.year ?? null,
        participants: null,
        peak: null,
        playCount: null,
        ratedAt: null,
        recordLabels: album.recordLabel ? [album.recordLabel] : [],
        releaseDate: album.releaseDate ?? null,
        releaseType: album.releaseType ?? 'album',
        releaseTypes: album.releaseType ? [album.releaseType] : ['album'],
        releaseYear: album.year ?? null,
        size: null,
        songCount: album.songCount ?? mappedSongs?.length ?? null,
        songs: mappedSongs,
        sortName: album.name,
        starredAt: null,
        tags: null,
        thumbHash: null,
        trackYearRange: null,
        updatedAt: EPOCH_ISO,
        userFavorite: false,
        userRating: null,
        version: null,
    };
}

export function streamingArtistToAlbumArtist(
    artist: StreamingArtist,
    overrides?: Partial<AlbumArtist>,
): AlbumArtist {
    const runtime = getDesktopBridge()?.runtimeInfo;
    const imageUrl = artist.imageUrl
        ? buildLocalCoverCacheUrl(
              artist.imageUrl,
              `stream:artist:${artist.platform}:${artist.id}`,
              runtime,
              'normal',
          )
        : null;
    const id = buildOnlineArtistId(artist.platform, artist.id, artist.name, artist.source);

    return {
        _itemType: LibraryItem.ALBUM_ARTIST,
        _serverId: `online:${artist.platform}`,
        _serverType: ServerType.LOCAL,
        albumCount: null,
        biography: null,
        blurHash: null,
        dominantColor: null,
        duration: null,
        genres: [],
        id,
        imageId: null,
        imageUrl,
        lastPlayedAt: null,
        mbz: null,
        missing: null,
        name: artist.name,
        playCount: null,
        ratedAt: null,
        similarArtists: null,
        songCount: null,
        starredAt: null,
        thumbHash: null,
        userFavorite: false,
        userRating: null,
        ...overrides,
    };
}

function safeDecodeURIComponent(value: string): string {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

function toAlbumArtist(
    relatedArtist: RelatedArtist,
    serverId: string,
    serverType: ServerType,
): AlbumArtist {
    return {
        _itemType: LibraryItem.ALBUM_ARTIST,
        _serverId: serverId,
        _serverType: serverType,
        albumCount: null,
        biography: null,
        blurHash: null,
        dominantColor: null,
        duration: null,
        genres: [],
        id: relatedArtist.id,
        imageId: relatedArtist.imageId,
        imageUrl: relatedArtist.imageUrl,
        lastPlayedAt: null,
        mbz: null,
        missing: null,
        name: relatedArtist.name,
        playCount: null,
        ratedAt: null,
        similarArtists: null,
        songCount: null,
        starredAt: null,
        thumbHash: null,
        userFavorite: relatedArtist.userFavorite,
        userRating: relatedArtist.userRating,
    };
}
