import { LyricsSongMetadata, Song } from '/@/shared/types/domain-types';

/**
 * Changes when the file behind a song id is replaced, so stale matches are not reused. The native
 * and Subsonic APIs only agree on the size; they round durations and name containers differently.
 */
export const getMediaVersion = ({ duration, size }: Pick<Song, 'duration' | 'size'>): string =>
    size ? `size:${size}` : `seconds:${Math.floor((duration || 0) / 1000)}`;

/** The only song fields external lyrics providers need. */
export const getLyricsSongMetadata = (song: Song): LyricsSongMetadata => ({
    album: song.album ?? null,
    albumArtistName: song.albumArtistName ?? '',
    artistName: song.artistName ?? '',
    artists: (song.artists ?? []).slice(0, 64).map(({ name }) => ({ name })),
    duration: song.duration || 0,
    name: song.name,
});
