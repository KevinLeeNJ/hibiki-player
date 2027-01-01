import { expect, it } from 'vitest';

import { getLyricsSongMetadata, getMediaVersion } from '/@/shared/lyrics/song-identity';
import { Song } from '/@/shared/types/domain-types';

const song = {
    album: null,
    artistName: 'Artist',
    artists: [{ id: 'private-id', name: 'Artist' }],
    container: 'flac',
    duration: 1234.4,
    imageUrl: 'https://library.test/cover?t=token',
    name: 'Song',
    path: '/music/song.flac',
    size: 10,
} as unknown as Song;

it('changes with the media file and tolerates missing properties', () => {
    expect(getMediaVersion(song)).toBe('size:10');
    expect(getMediaVersion({ ...song, size: 11 })).not.toBe(getMediaVersion(song));
    expect(getMediaVersion({ duration: NaN, size: 0 })).toBe('seconds:0');
});

it('matches the same file returned by the native and Subsonic APIs', () => {
    const subsonic = { ...song, container: 'mpeg', duration: 1000 };
    expect(getMediaVersion(subsonic)).toBe(getMediaVersion(song));
    expect(getMediaVersion({ duration: 243700, size: 0 })).toBe(
        getMediaVersion({ duration: 243000, size: 0 }),
    );
});

it('sends providers matching metadata without library identifiers or addresses', () => {
    expect(getLyricsSongMetadata(song)).toEqual({
        album: null,
        albumArtistName: '',
        artistName: 'Artist',
        artists: [{ name: 'Artist' }],
        duration: 1234.4,
        name: 'Song',
    });
});
