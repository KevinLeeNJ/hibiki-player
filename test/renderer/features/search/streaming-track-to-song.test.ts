import { describe, expect, it } from 'vitest';

import {
    bilibiliPageToSong,
    isOnlineSong,
    isPlayableOnlineTrack,
    ONLINE_BILI_SERVER_ID,
    parseBiliSongId,
    streamingTrackToSong,
} from '/@/renderer/features/search/utils/streaming-track-to-song';
import { BilibiliPage, StreamingTrack } from '/@/shared/backend/streaming';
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
        expect(isPlayableOnlineTrack({ ...sampleBiliTrack, platform: 'wy' })).toBe(false);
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
});
