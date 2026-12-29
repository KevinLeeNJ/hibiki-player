import {
    BilibiliPage,
    StreamingPlatform,
    StreamingPlaylist,
    StreamingTrack,
} from '/@/shared/backend/streaming';
import {
    LibraryItem,
    Playlist,
    RelatedArtist,
    ServerType,
    Song,
} from '/@/shared/types/domain-types';
import { filterCanonicalGenres } from '/@/shared/utils/canonical-genre';

export const ONLINE_BILI_SERVER_ID = 'online:bili';
export const PLAYABLE_STREAMING_PLATFORMS: readonly StreamingPlatform[] = [
    'wy',
    'tx',
    'kg',
    'bili',
];
const BILI_ID_PREFIX = 'bili:';
const EPOCH_ISO = new Date(0).toISOString();

export type OnlinePlaylistRow = Playlist & {
    _onlinePlaylist: StreamingPlaylist;
};

export type OnlineSearchRow = Song & {
    _onlineTrack: StreamingTrack;
    _playableSong: null | Song;
};

export function bilibiliPageToSong(track: StreamingTrack, page: BilibiliPage): Song {
    const title = page.part
        ? `${track.title} - P${page.page} ${page.part}`
        : `${track.title} - P${page.page}`;
    return buildBaseSong(
        track,
        `${BILI_ID_PREFIX}${track.id}:${page.cid}`,
        title,
        page.durationSecs * 1000,
        page.page,
    );
}

export function buildOnlineAlbumId(platform: StreamingPlatform, albumId?: null | string): string {
    const trimmed = albumId?.trim();
    if (!trimmed) {
        return '';
    }
    return `online:${platform}:album:${encodeURIComponent(trimmed)}`;
}

export function buildOnlineArtistId(
    platform: StreamingPlatform,
    artistId?: null | string,
    name?: null | string,
    source?: null | string,
): string {
    const trimmedId = artistId?.trim();
    if (source === 'lastfm' || trimmedId?.startsWith('lastfm:')) {
        const rawName = trimmedId?.startsWith('lastfm:')
            ? trimmedId.slice('lastfm:'.length)
            : (name ?? '');
        return `online:${platform}:artist:lastfm:${encodeURIComponent(rawName.trim())}`;
    }
    if (trimmedId) {
        return `online:${platform}:artist:${encodeURIComponent(trimmedId)}`;
    }
    return `online:${platform}:artist:name:${encodeURIComponent((name ?? '').trim())}`;
}

export function isOnlineSong(song?: null | Pick<Song, '_serverId'>): boolean {
    return Boolean(song?._serverId?.startsWith('online:'));
}

export function isPlayableOnlineTrack(track: StreamingTrack): boolean {
    return PLAYABLE_STREAMING_PLATFORMS.includes(track.platform);
}

export function parseBiliSongId(songId: string): null | { bvid: string; cid?: number } {
    if (!songId.startsWith(BILI_ID_PREFIX)) {
        return null;
    }
    const rest = songId.slice(BILI_ID_PREFIX.length).trim();
    if (!rest) {
        return null;
    }
    const [bvid, rawCid] = rest.split(':');
    if (!bvid) {
        return null;
    }
    if (rawCid !== undefined && rawCid !== '') {
        const cid = Number(rawCid);
        if (!Number.isInteger(cid) || cid <= 0) {
            return null;
        }
        return { bvid, cid };
    }
    return { bvid };
}

export function streamingPlaylistToPlaylist(
    playlist: StreamingPlaylist,
    coverUrl?: null | string,
): OnlinePlaylistRow {
    return {
        _itemType: LibraryItem.PLAYLIST,
        _onlinePlaylist: playlist,
        _serverId: `online:${playlist.platform}`,
        _serverType: ServerType.LOCAL,
        blurHash: null,
        description: null,
        dominantColor: null,
        duration: null,
        evaluatedAt: null,
        genres: [],
        id: `online:${playlist.platform}:playlist:${playlist.id}`,
        imageId: null,
        imageUrl: coverUrl ?? playlist.coverUrl,
        name: playlist.name,
        owner: playlist.creator,
        ownerId: null,
        public: null,
        size: null,
        songCount: playlist.trackCount,
        thumbHash: null,
    };
}

export function streamingTrackToSong(track: StreamingTrack): Song {
    return buildBaseSong(
        track,
        track.platform === 'bili'
            ? `${BILI_ID_PREFIX}${track.id}`
            : `online:${track.platform}:${track.id}`,
        track.title,
        track.durationMs ?? 0,
        track.trackNumber && track.trackNumber > 0 ? track.trackNumber : 0,
    );
}

export function streamingTrackToTableRow(
    track: StreamingTrack,
    coverUrl: null | string,
): OnlineSearchRow {
    const song = streamingTrackToSong(track);
    return {
        ...song,
        _onlineTrack: track,
        _playableSong: isPlayableOnlineTrack(track) ? song : null,
        artists: [],
        imageUrl: coverUrl ?? song.imageUrl,
        trackSubtitle: track.aliases?.[0] ?? null,
    };
}

function buildBaseSong(
    track: StreamingTrack,
    id: string,
    name: string,
    duration: number,
    trackNumber: number,
): Song {
    const artists = buildRelatedArtists(track);
    const artistName = artists.map((artist) => artist.name).join(' · ');
    const albumName = track.album ?? (track.platform === 'bili' ? 'Bilibili' : '');
    const serverId = `online:${track.platform}`;
    const genres = filterCanonicalGenres(
        (track.genres ?? [])
            .map((genre) => genre.trim())
            .filter(Boolean)
            .map((genre) => ({
                _itemType: LibraryItem.GENRE as const,
                _serverId: serverId,
                _serverType: ServerType.LOCAL,
                albumCount: null,
                id: '',
                imageId: null,
                imageUrl: null,
                name: genre,
                songCount: null,
            })),
    );

    return {
        _itemType: LibraryItem.SONG,
        _onlineSource:
            track.platform === 'wy' || track.platform === 'tx' || track.platform === 'kg'
                ? { id: track.id, platform: track.platform }
                : undefined,
        _serverId: serverId,
        _serverType: ServerType.LOCAL,
        album: albumName,
        albumArtistName: artistName,
        albumArtists: artists,
        albumId: buildOnlineAlbumId(track.platform, track.albumId),
        artistName,
        artists,
        bitDepth: null,
        bitRate: 0,
        blurHash: null,
        bpm: null,
        channels: null,
        codec: null,
        comment: track.description ?? null,
        compilation: false,
        container: track.platform === 'bili' ? 'm4a' : null,
        createdAt: EPOCH_ISO,
        date: null,
        discNumber: 1,
        discSubtitle: null,
        duration,
        explicitStatus: null,
        folderId: null,
        gain: null,
        genres,
        id,
        imageId: null,
        imageUrl: track.coverUrl,
        lastPlayedAt: null,
        libraryId: null,
        libraryName: null,
        lyrics: null,
        mbzAlbumId: null,
        mbzAlbumType: null,
        mbzRecordingId: null,
        mbzReleaseGroupId: null,
        mbzTrackId: null,
        missing: false,
        name,
        originalDate: null,
        originalYear: track.year,
        participants: null,
        path: track.webUrl,
        peak: null,
        playCount: 0,
        releaseDate: track.releaseDate ?? null,
        releaseYear: track.year,
        sampleRate: null,
        size: 0,
        sortName: name,
        tags: null,
        thumbHash: null,
        trackNumber,
        trackSubtitle: null,
        updatedAt: EPOCH_ISO,
        userFavorite: false,
        userRating: null,
        year: track.year,
    };
}

function buildRelatedArtists({
    artistIds,
    artists: names,
    platform,
}: StreamingTrack): RelatedArtist[] {
    if (names.length === 0) {
        return [];
    }
    const expanded: Array<{ id?: string; name: string }> = [];
    for (let index = 0; index < names.length; index += 1) {
        const rawName = names[index] ?? '';
        const rawId = artistIds?.[index]?.trim();
        const splitNames = rawName
            .replaceAll(';;', ';')
            .split(/[;；]/)
            .map((part) => part.trim())
            .filter(Boolean);
        if (splitNames.length <= 1) {
            const name = splitNames[0] ?? rawName.trim();
            if (name) {
                expanded.push({ id: rawId, name });
            }
        } else {
            for (const part of splitNames) {
                expanded.push({ id: undefined, name: part });
            }
        }
    }
    return expanded.map(({ id: artistId, name }, index) => {
        const id = artistId
            ? buildOnlineArtistId(platform, artistId, name)
            : `online:${platform}:artist:${index}:${encodeURIComponent(name)}`;
        return {
            id,
            imageId: null,
            // Never reuse a track's album artwork as an artist avatar.
            imageUrl: null,
            name,
            userFavorite: false,
            userRating: null,
        };
    });
}
