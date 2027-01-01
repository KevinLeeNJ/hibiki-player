import { generatePath } from 'react-router';
import { describe, expect, it } from 'vitest';

import {
    getOnlinePlatform,
    isOnlineAlbumId,
    isOnlineArtistId,
    mergeRelatedArtists,
    parseOnlineAlbumId,
    parseOnlineArtistId,
    streamingAlbumToAlbum,
} from '/@/renderer/features/artists/api/merge-streaming';
import {
    bilibiliPageToSong,
    isOnlineSong,
    isPlayableOnlineTrack,
    ONLINE_BILI_SERVER_ID,
    parseBiliSongId,
    streamingTrackToSong,
} from '/@/renderer/features/search/utils/streaming-track-to-song';
import { AppRoute } from '/@/renderer/router/routes';
import { BilibiliPage, StreamingAlbum, StreamingTrack } from '/@/shared/backend/streaming';
import { LibraryItem, ServerType } from '/@/shared/types/domain-types';

const sampleBiliTrack: StreamingTrack = {
    album: null,
    albumId: null,
    artists: ['Tester UP'],
    cleanTitle: 'Demo Track',
    coverUrl: 'https://i0.hdslb.com/bfs/archive/demo.jpg',
    durationMs: 245_000,
    extra: { bvid: 'BV1xx411c7mD' },
    id: 'BV1xx411c7mD',
    pageCount: 2,
    platform: 'bili',
    qualities: [],
    title: 'Demo Track',
    trackNumber: null,
    webUrl: 'https://www.bilibili.com/video/BV1xx411c7mD',
    year: 2024,
};

describe('streaming-track-to-song', () => {
    it('identifies online songs and playable tracks', () => {
        expect(isOnlineSong({ _serverId: ONLINE_BILI_SERVER_ID })).toBe(true);
        expect(isOnlineSong({ _serverId: 'server-1' })).toBe(false);
        expect(isOnlineSong(null)).toBe(false);
        expect(isPlayableOnlineTrack(sampleBiliTrack)).toBe(true);
        expect(isPlayableOnlineTrack({ ...sampleBiliTrack, platform: 'wy' })).toBe(true);
        expect(isPlayableOnlineTrack({ ...sampleBiliTrack, platform: 'tx' })).toBe(true);
        expect(isPlayableOnlineTrack({ ...sampleBiliTrack, platform: 'kg' })).toBe(true);
    });

    it('parses bilibili song ids with and without cid', () => {
        expect(parseBiliSongId('bili:BV1xx411c7mD')).toEqual({ bvid: 'BV1xx411c7mD' });
        expect(parseBiliSongId('bili:BV1xx411c7mD:987654')).toEqual({
            bvid: 'BV1xx411c7mD',
            cid: 987654,
        });
        expect(parseBiliSongId('bili:BV1xx411c7mD:notanumber')).toBeNull();
        expect(parseBiliSongId('local:123')).toBeNull();
        expect(parseBiliSongId('bili:')).toBeNull();
    });

    it('converts a bilibili StreamingTrack to a Song', () => {
        const song = streamingTrackToSong(sampleBiliTrack);
        expect(song._itemType).toBe(LibraryItem.SONG);
        expect(song._serverId).toBe(ONLINE_BILI_SERVER_ID);
        expect(song._serverType).toBe(ServerType.LOCAL);
        expect(song.id).toBe('bili:BV1xx411c7mD');
        expect(song.name).toBe('Demo Track');
        expect(song.album).toBe('Bilibili');
        expect(song.artistName).toBe('Tester UP');
        expect(song.duration).toBe(245_000);
        expect(song.imageId).toBeNull();
        expect(song.imageUrl).toBe('https://i0.hdslb.com/bfs/archive/demo.jpg');
        expect(song.path).toBe('https://www.bilibili.com/video/BV1xx411c7mD');
    });

    it('converts a bilibili multi-part page to a Song', () => {
        const page: BilibiliPage = {
            cid: 112233,
            durationSecs: 185,
            page: 2,
            part: 'Instrumental',
        };
        const song = bilibiliPageToSong(sampleBiliTrack, page);
        expect(song.id).toBe('bili:BV1xx411c7mD:112233');
        expect(song.name).toBe('Demo Track - P2 Instrumental');
        expect(song.duration).toBe(185_000);
        expect(song.trackNumber).toBe(2);
        expect(song._serverId).toBe(ONLINE_BILI_SERVER_ID);
    });

    it('maps albumId, artistIds, genres, releaseDate, and description and encodes slashes', () => {
        const wyTrack: StreamingTrack = {
            album: 'Greatest Hits',
            albumId: 'alb/99',
            artistIds: ['art-1', ''],
            artists: ['AC/DC', 'Guest'],
            cleanTitle: 'Thunder',
            coverUrl: 'https://example.com/cover.jpg',
            description: 'Live version',
            durationMs: 210_000,
            extra: {},
            genres: ['Rock', 'Hard Rock'],
            id: '4242',
            pageCount: null,
            platform: 'wy',
            qualities: [],
            releaseDate: '1990-09-24',
            title: 'Thunder',
            trackNumber: 3,
            webUrl: 'https://music.163.com/#/song?id=4242',
            year: 1990,
        };

        const song = streamingTrackToSong(wyTrack);
        expect(song.albumId).toBe('online:wy:album:alb%2F99');
        expect(song.genres.map((g) => g.name)).toEqual(['rock']);
        expect(song.releaseDate).toBe('1990-09-24');
        expect(song.comment).toBe('Live version');
        expect(song.artists[0].id).toBe('online:wy:artist:art-1');
        expect(song.artists[1].id).toBe('online:wy:artist:1:Guest');

        const encodedTrack: StreamingTrack = {
            ...wyTrack,
            artistIds: undefined,
            artists: ['AC/DC'],
        };
        const encodedSong = streamingTrackToSong(encodedTrack);
        expect(encodedSong.artists[0].id).toBe('online:wy:artist:0:AC%2FDC');
        const generatedPath = generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
            albumArtistId: encodedSong.artists[0].id,
        });
        expect(generatedPath.startsWith('/library/album-artists/')).toBe(true);
        // Single dynamic segment without unencoded '/' splitting the route
        expect(generatedPath.slice('/library/album-artists/'.length)).not.toContain('/');
        expect(parseOnlineArtistId(encodedSong.artists[0].id)).toEqual({
            name: 'AC/DC',
            platform: 'wy',
        });
        expect(parseOnlineAlbumId(song.albumId)).toEqual({
            albumId: 'alb/99',
            platform: 'wy',
        });
        expect(isOnlineAlbumId(song.albumId)).toBe(true);
        expect(isOnlineArtistId(encodedSong.artists[0].id)).toBe(true);
    });

    it('merges related artists with local priority and detects lastfm/platform sources', () => {
        const merged = mergeRelatedArtists(
            [
                {
                    id: 'local-1',
                    imageId: 'cov-1',
                    imageUrl: null,
                    name: 'Jay Chou',
                    userFavorite: true,
                    userRating: 5,
                },
            ],
            [
                {
                    id: '6452',
                    imageUrl: 'https://wy.example/jay.jpg',
                    name: 'Jay Chou',
                    platform: 'wy',
                    webUrl: null,
                },
                {
                    id: 'lastfm:AC/DC',
                    imageUrl: 'https://lfm.example/acdc.jpg',
                    name: 'AC/DC',
                    platform: 'wy',
                    source: 'lastfm',
                    webUrl: 'https://www.last.fm/music/AC%2FDC',
                },
                {
                    id: '0025NhlN2yWrP4',
                    imageUrl: 'https://tx.example/jj.jpg',
                    name: 'JJ Lin',
                    platform: 'tx',
                    webUrl: null,
                },
            ],
            'local-srv',
            ServerType.LOCAL,
        );

        expect(merged).toHaveLength(3);
        expect(merged[0].id).toBe('local-1');
        expect(merged[1].id).toBe('online:wy:artist:lastfm:AC%2FDC');
        expect(getOnlinePlatform(merged[1])).toBe('lastfm');
        expect(parseOnlineArtistId(merged[1].id)).toEqual({
            name: 'AC/DC',
            platform: 'wy',
            source: 'lastfm',
        });
        expect(getOnlinePlatform(merged[2])).toBe('tx');
    });

    it('converts StreamingAlbum to domain Album with songs', () => {
        const rawAlbum: StreamingAlbum = {
            artistIds: ['6452'],
            artists: ['Jay Chou'],
            coverUrl: 'https://wy.example/fantasy.jpg',
            description: 'Classic album',
            durationMs: null,
            genres: ['Mandopop'],
            id: '18905',
            name: 'Fantasy',
            platform: 'wy',
            recordLabel: 'Alfa Music',
            releaseDate: '2001-09-14',
            releaseType: 'Album',
            songCount: 10,
            webUrl: null,
            year: 2001,
        };
        const album = streamingAlbumToAlbum(rawAlbum, [
            {
                album: 'Fantasy',
                albumId: '18905',
                artistIds: ['6452'],
                artists: ['Jay Chou'],
                cleanTitle: 'Simple Love',
                coverUrl: null,
                durationMs: 270_000,
                extra: {},
                id: '186016',
                pageCount: null,
                platform: 'wy',
                qualities: [],
                title: 'Simple Love',
                trackNumber: 2,
                webUrl: null,
                year: 2001,
            },
        ]);

        expect(album.id).toBe('online:wy:album:18905');
        expect(album.duration).toBe(270_000);
        expect(album.genres.map((g) => g.name)).toEqual(['Mandopop']);
        expect(album.recordLabels).toEqual(['Alfa Music']);
        expect(album.songs).toHaveLength(1);
        expect(album.songs?.[0].albumId).toBe('online:wy:album:18905');
    });
});
