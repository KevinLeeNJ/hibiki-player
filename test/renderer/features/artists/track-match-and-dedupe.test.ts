import { describe, expect, it } from 'vitest';

import { mergeSongs } from '/@/renderer/features/artists/api/merge-streaming';
import { coreSongTitle, isSameTrack } from '/@/renderer/features/artists/utils/track-match';
import { streamingTrackToSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import { StreamingTrack } from '/@/shared/backend/streaming';
import { LibraryItem, ServerType, Song } from '/@/shared/types/domain-types';

function makeLocalSong(overrides: Partial<Song>): Song {
    return {
        _itemType: LibraryItem.SONG,
        _serverId: 'local-1',
        _serverType: ServerType.LOCAL,
        album: 'Test Album',
        albumArtistName: '陈奕迅',
        albumArtists: [],
        albumId: 'al-1',
        artistName: '陈奕迅',
        artists: [],
        bitDepth: null,
        bitRate: 320,
        blurHash: null,
        bpm: null,
        channels: null,
        codec: 'flac',
        comment: null,
        compilation: false,
        container: 'flac',
        createdAt: new Date(0).toISOString(),
        date: null,
        discNumber: 1,
        discSubtitle: null,
        duration: 256_000,
        explicitStatus: null,
        folderId: null,
        gain: null,
        genres: [],
        id: 'local-song-1',
        imageId: null,
        imageUrl: null,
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
        name: '孤勇者- 《英雄联盟：双城之战》动画剧集中文主题曲',
        originalDate: null,
        originalYear: 2021,
        participants: null,
        path: '/music/guyongzhe.flac',
        peak: null,
        playCount: 0,
        releaseDate: null,
        releaseYear: 2021,
        sampleRate: null,
        size: 0,
        sortName: '孤勇者',
        tags: null,
        thumbHash: null,
        trackNumber: 1,
        trackSubtitle: null,
        updatedAt: new Date(0).toISOString(),
        userFavorite: false,
        userRating: null,
        year: 2021,
        ...overrides,
    };
}

function makeStreamingTrack(overrides: Partial<StreamingTrack>): StreamingTrack {
    return {
        album: '孤勇者',
        albumId: '136000000',
        artistIds: ['2116'],
        artists: ['陈奕迅'],
        cleanTitle: '孤勇者',
        coverUrl: null,
        durationMs: 256_000,
        extra: {},
        genres: [],
        id: 'wy-1',
        pageCount: null,
        platform: 'wy',
        qualities: [],
        title: '孤勇者',
        trackNumber: null,
        webUrl: 'https://music.163.com/#/song?id=wy-1',
        year: 2021,
        ...overrides,
    };
}

describe('multi-signal track matching and deduplication', () => {
    it('strips OST and subtitle suffixes for core title matching', () => {
        expect(coreSongTitle('孤勇者- 《英雄联盟：双城之战》动画剧集中文主题曲')).toBe('孤勇者');
        expect(coreSongTitle('孤勇者')).toBe('孤勇者');
    });

    it('matches subtitle variants and guards against unrelated prefix collisions', () => {
        expect(
            isSameTrack(
                { durationMs: 256_000, title: '孤勇者- 《英雄联盟：双城之战》动画剧集中文主题曲' },
                { durationMs: 256_000, title: '孤勇者' },
            ),
        ).toBe(true);

        expect(
            isSameTrack(
                { durationMs: 180_000, title: 'Love' },
                { durationMs: 235_000, title: 'Love Story' },
            ),
        ).toBe(false);
    });

    it('matches by disc + track number + duration within the same album unless numbers are bogus', () => {
        expect(
            isSameTrack(
                { discNumber: 1, durationMs: 200_000, title: '光', trackNumber: 2 },
                { discNumber: 1, durationMs: 201_500, title: 'Light', trackNumber: 2 },
                { sameAlbum: true },
            ),
        ).toBe(true);

        expect(
            isSameTrack(
                { discNumber: 1, durationMs: 200_000, title: '病', trackNumber: 1 },
                { discNumber: 1, durationMs: 200_000, title: '圈', trackNumber: 1 },
                { ignoreDuplicateTrackNumbers: true, sameAlbum: true },
            ),
        ).toBe(false);
    });

    it('keeps local track and drops online duplicate in mergeSongs', () => {
        const local = makeLocalSong({});
        const online = makeStreamingTrack({});
        const merged = mergeSongs([local], [online]);
        expect(merged).toHaveLength(1);
        expect(merged[0].id).toBe('local-song-1');
    });

    it('does not fabricate track number 1 for standalone online tracks', () => {
        const song = streamingTrackToSong(makeStreamingTrack({ trackNumber: null }));
        expect(song.trackNumber).toBe(0);
    });
});
