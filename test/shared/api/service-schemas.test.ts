import { expect, it } from 'vitest';

import { jfType } from '/@/shared/api/jellyfin/jellyfin-types';
import { NDSongQueryNumberOperators, ndType } from '/@/shared/api/navidrome/navidrome-types';
import { ssType } from '/@/shared/api/subsonic/subsonic-types';

it('keeps per-resource required and nullable fields when sharing media schemas', () => {
    const jf = jfType._response;
    expect(jf.musicFolder.shape.UserData.isOptional()).toBe(false);
    expect(jf.song.shape.UserData.isOptional()).toBe(true);

    const nd = ndType._response;
    expect(nd.album.shape.genres.isNullable()).toBe(true);
    expect(nd.albumArtist.shape.genres.isNullable()).toBe(false);
    expect(nd.album.shape.libraryId.isOptional()).toBe(false);
    expect(nd.song.shape.libraryId.isOptional()).toBe(true);

    const ss = ssType._response;
    expect(ss.album.shape.artist.isOptional()).toBe(false);
    expect(ss.song.shape.artist.isOptional()).toBe(true);
});

it('retains the Navidrome numeric operator order used by filter editors', () => {
    expect(NDSongQueryNumberOperators.map(({ value }) => value)).toEqual([
        'is',
        'isNot',
        'isMissing',
        'isPresent',
        'contains',
        'notContains',
        'gt',
        'lt',
        'inTheRange',
    ]);
});
