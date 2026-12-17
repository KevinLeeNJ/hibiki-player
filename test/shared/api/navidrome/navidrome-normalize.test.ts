import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { ndNormalize } from '/@/shared/api/navidrome/navidrome-normalize';
import { ndType } from '/@/shared/api/navidrome/navidrome-types';

type RawNavidromeSong = z.infer<typeof ndType._response.song>;

function createRawSong(overrides: Partial<RawNavidromeSong> = {}): RawNavidromeSong {
    return {
        album: 'Test Album',
        albumArtist: 'Test Artist',
        albumArtistId: 'ar-1',
        albumId: 'al-1',
        artist: 'Test Artist',
        artistId: 'ar-1',
        bitRate: 320,
        bookmarkPosition: 0,
        compilation: false,
        createdAt: '2025-01-01T00:00:00Z',
        discNumber: 1,
        duration: 200,
        genre: 'Pop',
        genres: [],
        hasCoverArt: true,
        id: 'sg-1',
        orderAlbumArtistName: 'test artist',
        orderAlbumName: 'test album',
        orderArtistName: 'test artist',
        orderTitle: 'test song',
        path: 'artist/album/01.flac',
        sampleRate: 44100,
        size: 1024,
        suffix: 'flac',
        title: 'Test Song',
        trackNumber: 1,
        updatedAt: '2025-01-01T00:00:00Z',
        year: 2025,
        ...overrides,
    };
}

describe('ndNormalize.song cover deduplication', () => {
    it('preserves song id when hasCoverArt is true', () => {
        const song = ndNormalize.song(
            createRawSong({ albumId: 'al-1', hasCoverArt: true, id: 'sg-1' }),
        );
        expect(song.imageId).toBe('sg-1');
    });

    it('falls back to shared albumId when hasCoverArt is false', () => {
        const song = ndNormalize.song(
            createRawSong({ albumId: 'al-1', hasCoverArt: false, id: 'sg-2' }),
        );
        expect(song.imageId).toBe('al-1');
    });

    it('returns null when neither hasCoverArt nor albumId is present', () => {
        const song = ndNormalize.song(
            createRawSong({ albumId: '', hasCoverArt: false, id: 'sg-3' }),
        );
        expect(song.imageId).toBeNull();
    });
});
