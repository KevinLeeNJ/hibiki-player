import type { Song } from '/@/shared/types/domain-types';

import { expect, it } from 'vitest';

import { rerankRemoteCandidates } from '/@/renderer/features/recommendation/remote-rerank';
import { jfNormalize } from '/@/shared/api/jellyfin/jellyfin-normalize';
import { ssNormalize } from '/@/shared/api/subsonic/subsonic-normalize';

it('uses the Subsonic legacy genre when the structured list is empty', () => {
    const song = ssNormalize.song(
        {
            contentType: 'audio/flac',
            created: '2025-01-01T00:00:00Z',
            discNumber: 1,
            genre: 'Pop/Rock',
            genres: [],
            id: 's',
            isDir: false,
            isVideo: false,
            parent: 'album',
            path: '/music/track.flac',
            size: 123456,
            suffix: 'flac',
            title: 'Track',
            type: 'music',
        },
        null,
    );
    expect(song.genres.map((g) => g.name)).toEqual(['Pop/Rock']);
});

it('keeps Jellyfin text genres for ranking without inventing filter IDs', () => {
    const seed = jfNormalize.song(
        {
            AlbumArtists: [],
            ArtistItems: [],
            Genres: ['Rock'],
            Id: 'j',
            MediaSources: [{}],
            Name: 'Track',
            Tags: ['Happy'],
        } as unknown as Parameters<typeof jfNormalize.song>[0],
        null,
    );
    expect(seed.genres).toEqual([]);
    expect(seed.tags).toEqual({ genre: ['Rock'], Happy: [] });
    const candidate = {
        ...seed,
        albumId: 'other',
        id: 'c',
        name: 'Other Track',
        tags: { GENRE: ['rock'] },
    };
    expect(rerankRemoteCandidates(seed, [candidate], { onlySimilar: true })).toEqual([candidate]);
});

it('accepts incomplete artist and genre arrays in cached tracks', () => {
    const seed = {
        _serverId: 'a',
        albumArtists: null,
        artistName: 'Artist',
        artists: null,
        genres: null,
        id: 'a',
    } as unknown as Song;
    const other = { ...seed, id: 'b' };
    expect(rerankRemoteCandidates(seed, [other], { onlySimilar: true })).toEqual([other]);
});

it('does not use tempo, favorite, play count or compilation artist alone as strict evidence', () => {
    const seed = { _serverId: 'a', artistName: 'Various Artists', bpm: 120, id: 'seed' } as Song;
    const candidate = { ...seed, id: 'candidate', playCount: 50, userFavorite: true };
    expect(rerankRemoteCandidates(seed, [candidate], { onlySimilar: true })).toEqual([]);
    const played = { ...seed, id: 'played', playCount: 5 };
    const unseen = { ...seed, id: 'unseen' };
    expect(
        rerankRemoteCandidates(seed, [unseen, played, candidate], { onlySimilar: false }),
    ).toEqual([candidate, played, unseen]);
});

it('keeps the richer duplicate and excludes other libraries before ranking', () => {
    const seed = { _serverId: 'a', artistName: 'Jane', id: 'seed' } as Song;
    const rich = { ...seed, id: 'rich', tags: { mood: ['quiet'] } };
    const sparse = { ...rich, artistName: '', tags: null };
    const other = { ...rich, _serverId: 'b', id: 'other' };
    expect(
        rerankRemoteCandidates(seed, [seed, other, sparse, rich], { onlySimilar: true }),
    ).toEqual([rich]);
});
