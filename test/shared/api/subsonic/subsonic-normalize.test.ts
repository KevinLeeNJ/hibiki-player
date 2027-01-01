import { describe, expect, it } from 'vitest';

import { ssNormalize } from '/@/shared/api/subsonic/subsonic-normalize';
import { ssType } from '/@/shared/api/subsonic/subsonic-types';
import { ServerListItemWithCredential, ServerType } from '/@/shared/types/domain-types';

const server = {
    credential: 'u=test&t=tok&s=salt',
    id: 'subsonic-1',
    name: 'Test',
    type: ServerType.SUBSONIC,
    url: 'https://example.com',
    username: 'test',
} as ServerListItemWithCredential;

describe('ssNormalize OpenSubsonic artist compliance', () => {
    it('preserves OpenSubsonic artists, albumArtists, displayArtist, and displayAlbumArtist without splitting', () => {
        const rawSong = ssType._response.song.parse({
            album: 'Split Check',
            albumArtists: [{ id: 'aa-1', name: 'P·K·14;重塑' }],
            albumId: 'al-1',
            artist: 'Legacy Artist',
            artistId: 'ar-legacy',
            artists: [
                { id: 'ar-1', name: '迈克尔·杰克逊' },
                { id: 'ar-2', name: 'A-39;沙包P' },
            ],
            contentType: 'audio/flac',
            created: '2025-01-01T00:00:00Z',
            discNumber: 1,
            displayAlbumArtist: 'P·K·14;重塑',
            displayArtist: '迈克尔·杰克逊 feat. A-39;沙包P',
            duration: 210,
            id: 'song-1',
            isDir: false,
            isVideo: false,
            parent: 'parent-1',
            path: '/music/song.flac',
            replayGain: { trackGain: 0 },
            size: 123456,
            suffix: 'flac',
            title: 'Track 1',
            type: 'music',
        });

        const normalized = ssNormalize.song(rawSong, server);
        expect(normalized.gain?.track).toBe(0);
        expect(normalized.artistName).toBe('迈克尔·杰克逊 feat. A-39;沙包P');
        expect(normalized.albumArtistName).toBe('P·K·14;重塑');
        expect(normalized.artists.map((a) => ({ id: a.id, name: a.name }))).toEqual([
            { id: 'ar-1', name: '迈克尔·杰克逊' },
            { id: 'ar-2', name: 'A-39;沙包P' },
        ]);
        expect(normalized.albumArtists.map((a) => ({ id: a.id, name: a.name }))).toEqual([
            { id: 'aa-1', name: 'P·K·14;重塑' },
        ]);
    });

    it('falls back to legacy single artist fields when OpenSubsonic arrays are absent and uses displayArtist on albums', () => {
        const rawSong = ssType._response.song.parse({
            album: 'Legacy Album',
            albumId: 'al-legacy',
            artist: '周杰伦;费玉清',
            artistId: 'ar-1',
            contentType: 'audio/mpeg',
            created: '2025-01-01T00:00:00Z',
            discNumber: 1,
            duration: 256,
            id: 'song-legacy',
            isDir: false,
            isVideo: false,
            parent: 'p-1',
            path: '/music/legacy.mp3',
            size: 4000,
            suffix: 'mp3',
            title: '千里之外',
            type: 'music',
        });

        const song = ssNormalize.song(rawSong, server);
        expect(song.artistName).toBe('周杰伦;费玉清');
        expect(song.artists.map((a) => ({ id: a.id, name: a.name }))).toEqual([
            { id: 'ar-1', name: '周杰伦;费玉清' },
        ]);

        const rawAlbum = ssType._response.albumListEntry.parse({
            album: 'Collab Album',
            artist: '周杰伦',
            artistId: 'ar-1',
            artists: [
                { id: 'ar-1', name: '周杰伦' },
                { id: 'ar-2', name: '费玉清' },
            ],
            coverArt: 'al-1',
            created: '2025-01-01T00:00:00Z',
            displayArtist: '周杰伦 & 费玉清',
            duration: 1200,
            id: 'al-1',
            isDir: true,
            isVideo: false,
            name: 'Collab Album',
            parent: 'p-1',
            songCount: 5,
            title: 'Collab Album',
        });

        const album = ssNormalize.album(rawAlbum, server);
        expect(album.albumArtistName).toBe('周杰伦 & 费玉清');
        expect(album.albumArtists.map((a) => ({ id: a.id, name: a.name }))).toEqual([
            { id: 'ar-1', name: '周杰伦' },
            { id: 'ar-2', name: '费玉清' },
        ]);
    });
});
