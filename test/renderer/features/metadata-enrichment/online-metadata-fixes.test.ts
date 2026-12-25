import { describe, expect, it } from 'vitest';

import { streamingTrackToSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import { StreamingTrack } from '/@/shared/backend/streaming';
import { filterCanonicalGenres, normalizeCanonicalGenre } from '/@/shared/utils/canonical-genre';

describe('canonical genre allowlist', () => {
    it('drops URLs, domains, IPs, filenames, languages, and noise tags', () => {
        const garbage = [
            'Http;',
            'Www.gkyw100.com',
            'Yinyue',
            '447509769.wma',
            '运营推荐巴黎奥运2024',
            'Dy.fh99.com',
            '忧郁',
            'Mp3',
            'Www.bybk.net',
            '英语',
            'Uploadfiles',
            '德语',
            'Res',
            '218.30.20.121:5699',
            '222.33.56.102:8089',
            'Wma.6qu.com',
            '爱情',
            'seen live',
            '2010s',
            'http://www.gkyw100.com/yinyue/447509769.wma',
        ];
        for (const tag of garbage) {
            expect(normalizeCanonicalGenre(tag), `expected "${tag}" to be rejected`).toBeNull();
        }
    });

    it('normalizes known CJK and English genres and deduplicates', () => {
        const result = filterCanonicalGenres([
            { id: '1', name: '流行' },
            { id: '2', name: 'Pop' },
            { id: '3', name: '华语流行' },
            { id: '4', name: 'Http;' },
            { id: '5', name: '纯音乐' },
            { id: '6', name: '古风' },
            { id: '7', name: '日语流行' },
        ]);
        expect(result.map((g) => g.name)).toEqual([
            'pop',
            'mandopop',
            'instrumental',
            'guofeng',
            'j_pop',
        ]);
    });
});

describe('streamingTrackToSong metadata hygiene', () => {
    const baseTrack: StreamingTrack = {
        album: '不如吃茶去',
        albumId: '968123',
        artistIds: ['123', '456'],
        artists: ['许嵩;;黄龄'],
        cleanTitle: '惊鸿一面',
        coverUrl: 'https://example.com/album-cover.jpg',
        durationMs: 256000,
        extra: {},
        genres: ['华语流行', 'Http;', 'Www.gkyw100.com', '古风'],
        id: 'track-1',
        pageCount: null,
        platform: 'wy',
        qualities: [],
        title: '惊鸿一面',
        trackNumber: 1,
        webUrl: 'https://music.163.com/#/song?id=track-1',
        year: 2014,
    };

    it('never reuses track album artwork as artist avatar', () => {
        const song = streamingTrackToSong(baseTrack);
        expect(song.imageUrl).toBe('https://example.com/album-cover.jpg');
        for (const artist of song.artists) {
            expect(artist.imageUrl).toBeNull();
        }
        for (const artist of song.albumArtists) {
            expect(artist.imageUrl).toBeNull();
        }
    });

    it('splits raw semicolon-delimited artists and filters garbage genres', () => {
        const song = streamingTrackToSong(baseTrack);
        expect(song.artists.map((a) => a.name)).toEqual(['许嵩', '黄龄']);
        expect(song.artistName).toBe('许嵩 · 黄龄');
        expect(song.genres.map((g) => g.name)).toEqual(['mandopop', 'guofeng']);
    });
});
