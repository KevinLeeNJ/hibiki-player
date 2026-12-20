import {
    Album,
    AlbumArtist,
    Artist,
    Folder,
    Genre,
    LibraryItem,
    Playlist,
    ServerType,
    Song,
} from '/@/shared/types/domain-types';

export interface RawLocalAlbum {
    albumArtistId: string;
    albumArtistName: string;
    compilation: boolean;
    coverId: null | string;
    createdAt: number;
    durationMs: number;
    favorite: boolean;
    genre: null | string;
    genres: string[];
    id: string;
    lastPlayedAt: null | number;
    name: string;
    playCount: number;
    ratedAt: null | number;
    rating: null | number;
    releaseDate: null | string;
    sizeBytes: number;
    songCount: number;
    sortName: string;
    starredAt: null | number;
    updatedAt: number;
    year: null | number;
}

export interface RawLocalArtist {
    albumCount: number;
    coverId: null | string;
    durationMs: number;
    favorite: boolean;
    id: string;
    lastPlayedAt: null | number;
    name: string;
    playCount: number;
    ratedAt: null | number;
    rating: null | number;
    songCount: number;
    starredAt: null | number;
}

export interface RawLocalFolderView {
    folders: Array<{ id: string; name: string; parentId: null | string }>;
    id: string;
    name: string;
    parentId: null | string;
    songs: RawLocalTrack[];
}

export interface RawLocalGenre {
    albumCount: number;
    id: string;
    name: string;
    songCount: number;
}

export interface RawLocalPlaylist {
    comment: null | string;
    coverId: null | string;
    createdAt: number;
    durationMs: number;
    id: string;
    name: string;
    public: boolean;
    sizeBytes: number;
    songCount: number;
    updatedAt: number;
}

export interface RawLocalTrack {
    albumArtistId: string;
    albumArtistName: string;
    albumId: string;
    albumName: string;
    albumSortName: string;
    artistId: string;
    artistName: string;
    bitDepth: null | number;
    bitRate: number;
    bpm: null | number;
    channels: null | number;
    codec: null | string;
    comment: null | string;
    compilation: boolean;
    container: null | string;
    coverId: null | string;
    createdAt: number;
    discNumber: number;
    discSubtitle: null | string;
    durationMs: number;
    favorite: boolean;
    fileName: string;
    folderId: string;
    genre: null | string;
    genres: string[];
    id: string;
    lastPlayedAt: null | number;
    libraryId: string;
    lyrics: null | string;
    mtimeMs: number;
    path: string;
    playCount: number;
    ratedAt: null | number;
    rating: null | number;
    relDir: string;
    releaseDate: null | string;
    rgAlbumGain: null | number;
    rgAlbumPeak: null | number;
    rgTrackGain: null | number;
    rgTrackPeak: null | number;
    sampleRate: null | number;
    sizeBytes: number;
    sortTitle: string;
    starredAt: null | number;
    title: string;
    trackNumber: number;
    updatedAt: number;
    year: null | number;
}

const isoOrNull = (ms: null | number | undefined): null | string =>
    typeof ms === 'number' && ms > 0 ? new Date(ms).toISOString() : null;

const isoOrNow = (ms: null | number | undefined): string =>
    typeof ms === 'number' && ms > 0 ? new Date(ms).toISOString() : new Date(0).toISOString();

const makeGenre = (name: string, serverId: string): Genre => ({
    _itemType: LibraryItem.GENRE,
    _serverId: serverId,
    _serverType: ServerType.LOCAL,
    albumCount: null,
    id: name,
    imageId: null,
    imageUrl: null,
    name,
    songCount: null,
});

export function normalizeLocalAlbum(raw: RawLocalAlbum, serverId: string): Album {
    return {
        _itemType: LibraryItem.ALBUM,
        _serverId: serverId,
        _serverType: ServerType.LOCAL,
        albumArtistName: raw.albumArtistName,
        albumArtists: [
            {
                id: raw.albumArtistId,
                imageId: raw.coverId,
                imageUrl: null,
                name: raw.albumArtistName,
                userFavorite: false,
                userRating: null,
            },
        ],
        artists: [
            {
                id: raw.albumArtistId,
                imageId: raw.coverId,
                imageUrl: null,
                name: raw.albumArtistName,
                userFavorite: false,
                userRating: null,
            },
        ],
        blurHash: null,
        comment: null,
        createdAt: isoOrNow(raw.createdAt),
        discs: null,
        dominantColor: null,
        duration: raw.durationMs,
        explicitStatus: null,
        gain: null,
        genres: (raw.genres ?? []).map((g) => makeGenre(g, serverId)),
        id: raw.id,
        imageId: raw.coverId,
        imageUrl: null,
        isCompilation: raw.compilation,
        lastPlayedAt: isoOrNull(raw.lastPlayedAt),
        mbzId: null,
        mbzReleaseGroupId: null,
        missing: false,
        name: raw.name,
        originalDate: raw.releaseDate,
        originalYear: raw.year,
        participants: null,
        peak: null,
        playCount: raw.playCount,
        ratedAt: isoOrNull(raw.ratedAt),
        recordLabels: [],
        releaseDate: raw.releaseDate,
        releaseType: null,
        releaseTypes: [],
        releaseYear: raw.year,
        size: raw.sizeBytes,
        songCount: raw.songCount,
        sortName: raw.sortName,
        starredAt: isoOrNull(raw.starredAt),
        tags: null,
        thumbHash: null,
        trackYearRange: raw.year ? { max: raw.year, min: raw.year } : null,
        updatedAt: isoOrNow(raw.updatedAt),
        userFavorite: raw.favorite,
        userRating: raw.rating,
        version: null,
    };
}

export function normalizeLocalArtist(
    raw: RawLocalArtist,
    serverId: string,
    itemType: LibraryItem.ALBUM_ARTIST,
): AlbumArtist;

export function normalizeLocalArtist(
    raw: RawLocalArtist,
    serverId: string,
    itemType: LibraryItem.ARTIST,
): Artist;
export function normalizeLocalArtist(
    raw: RawLocalArtist,
    serverId: string,
    itemType: LibraryItem.ALBUM_ARTIST | LibraryItem.ARTIST,
): AlbumArtist | Artist {
    return {
        _itemType: itemType,
        _serverId: serverId,
        _serverType: ServerType.LOCAL,
        albumCount: raw.albumCount,
        biography: null,
        blurHash: null,
        dominantColor: null,
        duration: raw.durationMs,
        genres: [],
        id: raw.id,
        imageId: raw.coverId,
        imageUrl: null,
        lastPlayedAt: isoOrNull(raw.lastPlayedAt),
        mbz: null,
        missing: false,
        name: raw.name,
        playCount: raw.playCount,
        ratedAt: isoOrNull(raw.ratedAt),
        similarArtists: [],
        songCount: raw.songCount,
        starredAt: isoOrNull(raw.starredAt),
        thumbHash: null,
        userFavorite: raw.favorite,
        userRating: raw.rating,
    };
}
export function normalizeLocalFolder(raw: RawLocalFolderView, serverId: string): Folder {
    return {
        _itemType: LibraryItem.FOLDER,
        _serverId: serverId,
        _serverType: ServerType.LOCAL,
        children: {
            folders: raw.folders.map((f) => ({
                _itemType: LibraryItem.FOLDER,
                _serverId: serverId,
                _serverType: ServerType.LOCAL,
                id: f.id,
                name: f.name,
                parentId: f.parentId ?? undefined,
            })),
            songs: raw.songs.map((s) => normalizeLocalSong(s, serverId)),
        },
        id: raw.id,
        name: raw.name,
        parentId: raw.parentId ?? undefined,
    };
}

export function normalizeLocalGenre(raw: RawLocalGenre, serverId: string): Genre {
    return {
        _itemType: LibraryItem.GENRE,
        _serverId: serverId,
        _serverType: ServerType.LOCAL,
        albumCount: raw.albumCount,
        id: raw.id,
        imageId: null,
        imageUrl: null,
        name: raw.name,
        songCount: raw.songCount,
    };
}

export function normalizeLocalPlaylist(raw: RawLocalPlaylist, serverId: string): Playlist {
    return {
        _itemType: LibraryItem.PLAYLIST,
        _serverId: serverId,
        _serverType: ServerType.LOCAL,
        blurHash: null,
        description: raw.comment,
        dominantColor: null,
        duration: raw.durationMs,
        evaluatedAt: null,
        genres: [],
        id: raw.id,
        imageId: raw.coverId,
        imageUrl: null,
        name: raw.name,
        owner: 'Local',
        ownerId: 'local',
        public: raw.public,
        size: raw.sizeBytes,
        songCount: raw.songCount,
        thumbHash: null,
    };
}

export function normalizeLocalSong(raw: RawLocalTrack, serverId: string): Song {
    const hasGain = raw.rgTrackGain !== null || raw.rgAlbumGain !== null;
    const hasPeak = raw.rgTrackPeak !== null || raw.rgAlbumPeak !== null;

    return {
        _itemType: LibraryItem.SONG,
        _serverId: serverId,
        _serverType: ServerType.LOCAL,
        album: raw.albumName,
        albumArtistName: raw.albumArtistName,
        albumArtists: [
            {
                id: raw.albumArtistId,
                imageId: raw.coverId,
                imageUrl: null,
                name: raw.albumArtistName,
                userFavorite: false,
                userRating: null,
            },
        ],
        albumId: raw.albumId,
        artistName: raw.artistName,
        artists: [
            {
                id: raw.artistId,
                imageId: raw.coverId,
                imageUrl: null,
                name: raw.artistName,
                userFavorite: false,
                userRating: null,
            },
        ],
        bitDepth: raw.bitDepth,
        bitRate: raw.bitRate,
        blurHash: null,
        bpm: raw.bpm,
        channels: raw.channels,
        codec: raw.codec,
        comment: raw.comment,
        compilation: raw.compilation,
        container: raw.container,
        createdAt: isoOrNow(raw.createdAt),
        date: raw.releaseDate,
        discNumber: raw.discNumber || 1,
        discSubtitle: raw.discSubtitle,
        duration: raw.durationMs,
        explicitStatus: null,
        folderId: raw.folderId,
        gain: hasGain
            ? {
                  album: raw.rgAlbumGain ?? undefined,
                  track: raw.rgTrackGain ?? undefined,
              }
            : null,
        genres: (raw.genres ?? []).map((g) => makeGenre(g, serverId)),
        id: raw.id,
        imageId: raw.coverId,
        imageUrl: null,
        lastPlayedAt: isoOrNull(raw.lastPlayedAt),
        libraryId: null,
        libraryName: null,
        lyrics: raw.lyrics,
        mbzAlbumId: null,
        mbzAlbumType: null,
        mbzRecordingId: null,
        mbzReleaseGroupId: null,
        mbzTrackId: null,
        missing: false,
        name: raw.title,
        originalDate: raw.releaseDate,
        originalYear: raw.year,
        participants: null,
        path: raw.path,
        peak: hasPeak
            ? {
                  album: raw.rgAlbumPeak ?? undefined,
                  track: raw.rgTrackPeak ?? undefined,
              }
            : null,
        playCount: raw.playCount,
        releaseDate: raw.releaseDate,
        releaseYear: raw.year,
        sampleRate: raw.sampleRate,
        size: raw.sizeBytes,
        sortName: raw.sortTitle,
        tags: null,
        thumbHash: null,
        trackNumber: raw.trackNumber,
        trackSubtitle: null,
        updatedAt: isoOrNow(raw.updatedAt),
        userFavorite: raw.favorite,
        userRating: raw.rating,
        year: raw.year,
    };
}
