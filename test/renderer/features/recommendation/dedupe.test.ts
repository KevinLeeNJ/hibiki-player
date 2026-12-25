import { describe, expect, it } from 'vitest';

import {
    dedupeSongsCrossPlatform,
    normalizeArtistName,
    normalizeTrackTitle,
    strictSongDedupeKey,
} from '/@/renderer/features/recommendation/dedupe';
import { LibraryItem, ServerType, type Song } from '/@/shared/types/domain-types';

function makeSong(
    id: string,
    name: string,
    artistName: string,
    serverId = 'srv-1',
    serverType = ServerType.LOCAL,
): Song {
    return {
        _itemType: LibraryItem.SONG,
        _serverId: serverId,
        _serverType: serverType,
        album: 'Album',
        albumArtistName: artistName,
        albumArtists: [],
        albumId: `al-${id}`,
        artistName,
        artists: [{ id: `ar-${id}`, name: artistName }],
        duration: 200_000,
        genres: [],
        id,
        missing: false,
        name,
    } as unknown as Song;
}

describe('recommendation/dedupe', () => {
    it('normalizes version suffixes, feat tags, and full-width/half-width titles', () => {
        expect(normalizeTrackTitle('晴天 (Live)')).toBe('晴天');
        expect(normalizeTrackTitle('晴天（现场版）')).toBe('晴天');
        expect(normalizeTrackTitle('Bohemian Rhapsody (Remastered 2011)')).toBe('bohemianrhapsody');
        expect(normalizeTrackTitle('Bohemian Rhapsody - 2011 Remaster')).toBe('bohemianrhapsody');
        expect(normalizeTrackTitle('Stay (feat. Justin Bieber) [Explicit]')).toBe('stay');
        expect(normalizeTrackTitle('Stay ft. Justin Bieber')).toBe('stay');
        expect(normalizeTrackTitle('Ｙｏａｓｏｂｉ　Ｎｉｇｈｔ (Acoustic Ver.)')).toBe(
            'yoasobinight',
        );
        expect(normalizeTrackTitle('Night Dancer (Instrumental)')).toBe('nightdancer');
    });

    it('extracts primary artist before collaboration delimiters', () => {
        expect(normalizeArtistName('Jay Chou / A-Mei')).toBe('jaychou');
        expect(normalizeArtistName('The Kid LAROI, Justin Bieber')).toBe('thekidlaroi');
        expect(normalizeArtistName('Daft Punk & Pharrell Williams')).toBe('daftpunk');
        expect(normalizeArtistName('Kenshi Yonezu feat. Suda Masaki')).toBe('kenshiyonezu');
        expect(normalizeArtistName('YOASOBI ft. Ayase')).toBe('yoasobi');
    });

    it('generates identical strict keys for Song and StreamingTrack variants', () => {
        const local = makeSong('local-1', '夜曲', '周杰伦');
        const onlineLive = {
            artists: ['周杰伦 / 方文山'],
            title: '夜曲（现场）',
        };
        const onlineRemaster = {
            artists: ['周杰伦'],
            title: '夜曲 (2024 Remastered)',
        };
        expect(strictSongDedupeKey(local)).toBe('夜曲::周杰伦');
        expect(strictSongDedupeKey(onlineLive)).toBe('夜曲::周杰伦');
        expect(strictSongDedupeKey(onlineRemaster)).toBe('夜曲::周杰伦');
        expect(strictSongDedupeKey({ name: '' })).toBe('');
    });

    it('prefers non-online library songs over online duplicates while preserving order', () => {
        const onlineFirst = makeSong(
            'online:wy:100',
            'Night Dancer (Live)',
            'imase',
            'online:wy',
            ServerType.SUBSONIC,
        );
        const other = makeSong(
            'online:tx:200',
            'Idol',
            'YOASOBI',
            'online:tx',
            ServerType.SUBSONIC,
        );
        const localMatch = makeSong('local-100', 'Night Dancer', 'imase', 'local-1');
        const onlineDup = makeSong(
            'online:kg:300',
            'Idol [Explicit]',
            'YOASOBI / Ayase',
            'online:kg',
            ServerType.SUBSONIC,
        );

        const result = dedupeSongsCrossPlatform([onlineFirst, other, localMatch, onlineDup]);
        expect(result.map((s) => s.id)).toEqual(['local-100', 'online:tx:200']);
    });

    it('excludes tracks matching queue/seed ids or cross-platform keys', () => {
        const seed = makeSong('seed-1', 'Lemon', '米津玄師');
        const queueSong = makeSong('q-1', 'Kick Back', 'Kenshi Yonezu');
        const candidates = [
            makeSong('online:wy:1', 'Lemon (Live)', '米津玄師', 'online:wy', ServerType.SUBSONIC),
            makeSong(
                'online:tx:2',
                'Kick Back (Remastered)',
                'Kenshi Yonezu feat. Daiki Tsuneta',
                'online:tx',
                ServerType.SUBSONIC,
            ),
            makeSong('local-3', 'Kanden', 'Kenshi Yonezu', 'local-1'),
        ];

        const result = dedupeSongsCrossPlatform(candidates, {
            excludeIds: [seed.id, queueSong.id],
            excludeKeys: [strictSongDedupeKey(seed), strictSongDedupeKey(queueSong)],
        });
        expect(result.map((s) => s.id)).toEqual(['local-3']);
    });
});
