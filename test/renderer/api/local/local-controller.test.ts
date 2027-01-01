import { beforeEach, describe, expect, it, vi } from 'vitest';

const queryMock = vi.fn();
const registerMock = vi.fn();
const scanMock = vi.fn();
const scanStatusMock = vi.fn();

vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        hostBridge: {
            localLibrary: {
                delete: vi.fn(),
                query: queryMock,
                register: registerMock,
                scan: scanMock,
                scanStatus: scanStatusMock,
            },
        },
        runtimeInfo: {
            host: 'tauri',
            isWindows: true,
        },
    }),
    isDesktop: () => true,
}));

import { LocalController } from '/@/renderer/api/local/local-controller';
import {
    normalizeLocalAlbum,
    normalizeLocalSong,
    type RawLocalAlbum,
    type RawLocalTrack,
} from '/@/renderer/api/local/local-normalize';
import { LibraryItem, ServerType } from '/@/shared/types/domain-types';

const baseTrack: RawLocalTrack = {
    albumArtistId: 'ar-1',
    albumArtistName: 'Haru Local',
    albumId: 'al-1',
    albumName: 'Local Horizon',
    albumSortName: 'Local Horizon',
    artistId: 'ar-1',
    artistName: 'Haru Local',
    bitDepth: 16,
    bitRate: 1411,
    bpm: 120,
    channels: 2,
    codec: 'WAV',
    comment: null,
    compilation: false,
    container: 'wav',
    coverId: 'cv-1234',
    createdAt: 1700000000000,
    discNumber: 1,
    discSubtitle: null,
    durationMs: 15000,
    favorite: true,
    fileName: '01 - Local Dawn.wav',
    folderId: 'fl-1',
    genre: 'Electronic',
    genres: ['Electronic'],
    id: 'tr-1',
    lastPlayedAt: null,
    libraryId: 'lib-1',
    lyrics: null,
    mtimeMs: 1700000000000,
    path: 'C:\\Music\\Local Dawn.wav',
    playCount: 3,
    ratedAt: null,
    rating: 4,
    relDir: 'Haru/Horizon',
    releaseDate: '2025',
    rgAlbumGain: null,
    rgAlbumPeak: null,
    rgTrackGain: -3.2,
    rgTrackPeak: 0.98,
    sampleRate: 44100,
    sizeBytes: 2646044,
    sortTitle: 'Local Dawn',
    starredAt: 1700000000000,
    title: 'Local Dawn',
    trackNumber: 1,
    updatedAt: 1700000000000,
    year: 2025,
};

describe('LocalController', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('normalizes tracks and albums with ServerType.LOCAL', () => {
        const song = normalizeLocalSong(baseTrack, 'lib-1');
        expect(song._serverType).toBe(ServerType.LOCAL);
        expect(song.imageId).toBe('cv-1234');
        expect(song.userFavorite).toBe(true);
        expect(song.userRating).toBe(4);
        expect(song.gain?.track).toBe(-3.2);

        const rawAlbum: RawLocalAlbum = {
            albumArtistId: 'ar-1',
            albumArtistName: 'Haru Local',
            compilation: false,
            coverId: 'cv-1234',
            createdAt: 1700000000000,
            durationMs: 15000,
            favorite: false,
            genre: 'Electronic',
            genres: ['Electronic'],
            id: 'al-1',
            lastPlayedAt: null,
            name: 'Local Horizon',
            playCount: 3,
            ratedAt: null,
            rating: null,
            releaseDate: '2025',
            sizeBytes: 2646044,
            songCount: 1,
            sortName: 'Local Horizon',
            starredAt: null,
            updatedAt: 1700000000000,
            year: 2025,
        };
        const album = normalizeLocalAlbum(rawAlbum, 'lib-1');
        expect(album._serverType).toBe(ServerType.LOCAL);
        expect(album._itemType).toBe(LibraryItem.ALBUM);
        expect(album.songCount).toBe(1);
    });

    it('builds runtime-specific local cover URLs', () => {
        const req = LocalController.getImageRequest({
            apiClientProps: { server: null, serverId: 'lib-1' },
            query: { id: 'cv-1234', itemType: LibraryItem.ALBUM },
        });
        expect(req?.url).toBe('http://hibiki-cover.localhost/local/cv-1234');
        expect(req?.cacheKey).toBe('local:cv-1234');
    });

    it('parses synced LRC lyrics and returns file stream URLs', async () => {
        queryMock.mockResolvedValueOnce({
            lyrics: '[00:01.00]First line\n[00:04.50]Second line',
        });
        const lyrics = await LocalController.getLyrics!({
            apiClientProps: { server: null, serverId: 'lib-1' },
            query: { songId: 'tr-1' },
        });
        expect(Array.isArray(lyrics)).toBe(true);
        expect((lyrics as Array<{ startMs: number; text: string }>)[0]).toEqual({
            startMs: 1000,
            text: 'First line',
        });

        queryMock.mockResolvedValueOnce({ url: 'file:///C:/Music/Local%20Dawn.wav' });
        const streamUrl = await LocalController.getStreamUrl({
            apiClientProps: { server: null, serverId: 'lib-1' },
            query: { id: 'tr-1', transcode: false },
        });
        expect(streamUrl).toBe('file:///C:/Music/Local%20Dawn.wav');
    });

    it('normalizes semicolon-separated multi-artists into individual clickable entries', () => {
        const song = normalizeLocalSong(
            {
                ...baseTrack,
                albumArtistName: 'A-39;沙包P;初音ミク',
                albumArtists: [
                    { id: 'ar-a39', name: 'A-39' },
                    { id: 'ar-shabao', name: '沙包P' },
                    { id: 'ar-miku', name: '初音ミク' },
                ],
                artistName: 'A-39;沙包P;初音ミク',
                artists: [
                    { id: 'ar-a39', name: 'A-39' },
                    { id: 'ar-shabao', name: '沙包P' },
                    { id: 'ar-miku', name: '初音ミク' },
                ],
            },
            'lib-1',
        );
        expect(song.artistName).toBe('A-39 · 沙包P · 初音ミク');
        expect(song.artists.map((a) => ({ id: a.id, name: a.name }))).toEqual([
            { id: 'ar-a39', name: 'A-39' },
            { id: 'ar-shabao', name: '沙包P' },
            { id: 'ar-miku', name: '初音ミク' },
        ]);
        expect(song.albumArtists).toHaveLength(3);
    });
});
