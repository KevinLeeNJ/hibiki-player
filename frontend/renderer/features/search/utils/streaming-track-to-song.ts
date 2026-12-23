import { BilibiliPage, StreamingTrack } from '/@/shared/backend/streaming';
import { LibraryItem, RelatedArtist, ServerType, Song } from '/@/shared/types/domain-types';

export const ONLINE_BILI_SERVER_ID = 'online:bili';
const BILI_ID_PREFIX = 'bili:';
const EPOCH_ISO = new Date(0).toISOString();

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

export function isOnlineSong(song?: null | Pick<Song, '_serverId'>): boolean {
    return Boolean(song?._serverId?.startsWith('online:'));
}

export function isPlayableOnlineTrack(track: StreamingTrack): boolean {
    return track.platform === 'bili';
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

export function streamingTrackToSong(track: StreamingTrack): Song {
    return buildBaseSong(
        track,
        `${BILI_ID_PREFIX}${track.id}`,
        track.title,
        track.durationMs ?? 0,
        track.trackNumber ?? 1,
    );
}

export function streamingTrackToTableRow(
    track: StreamingTrack,
    coverUrl: null | string,
): OnlineSearchRow {
    const playableSong = isPlayableOnlineTrack(track) ? streamingTrackToSong(track) : null;
    const baseSong = playableSong
        ? {
              ...playableSong,
              artists: [],
              imageUrl: coverUrl ?? playableSong.imageUrl,
              trackSubtitle: track.aliases?.[0] ?? null,
          }
        : {
              ...buildBaseSong(
                  track,
                  `online:${track.platform}:${track.id}`,
                  track.title,
                  track.durationMs ?? 0,
                  track.trackNumber ?? 0,
              ),
              _serverId: `online:${track.platform}`,
              album: track.album ?? '',
              artists: [],
              imageUrl: coverUrl,
              trackSubtitle: track.aliases?.[0] ?? null,
          };

    return {
        ...baseSong,
        _onlineTrack: track,
        _playableSong: playableSong,
    };
}

function buildBaseSong(
    track: StreamingTrack,
    id: string,
    name: string,
    duration: number,
    trackNumber: number,
): Song {
    const artists = buildRelatedArtists(track.artists, track.coverUrl);
    const artistName = track.artists.join(' · ');
    const albumName = track.album ?? 'Bilibili';

    return {
        _itemType: LibraryItem.SONG,
        _serverId: ONLINE_BILI_SERVER_ID,
        _serverType: ServerType.LOCAL,
        album: albumName,
        albumArtistName: artistName,
        albumArtists: artists,
        albumId: '',
        artistName,
        artists,
        bitDepth: null,
        bitRate: 0,
        blurHash: null,
        bpm: null,
        channels: null,
        codec: null,
        comment: null,
        compilation: false,
        container: 'm4a',
        createdAt: EPOCH_ISO,
        date: null,
        discNumber: 1,
        discSubtitle: null,
        duration,
        explicitStatus: null,
        folderId: null,
        gain: null,
        genres: [],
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
        releaseDate: null,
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

function buildRelatedArtists(names: string[], coverUrl: null | string): RelatedArtist[] {
    if (names.length === 0) {
        return [];
    }
    return names.map((name, index) => ({
        id: `online:bili:artist:${index}:${name}`,
        imageId: null,
        imageUrl: coverUrl,
        name,
        userFavorite: false,
        userRating: null,
    }));
}
