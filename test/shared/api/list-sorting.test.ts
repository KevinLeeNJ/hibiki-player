import { describe, expect, it } from 'vitest';

import {
    sortAlbumArtistList,
    sortAlbumList,
    sortSongList,
    sortSongsByFetchedOrder,
} from '/@/shared/api/utils';
import {
    Album,
    AlbumArtist,
    AlbumArtistListSort,
    AlbumListSort,
    LibraryItem,
    Song,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';

function track(id: string, album: string, artist: string, trackNumber: number) {
    return {
        album,
        albumArtists: [{ id: artist }],
        discNumber: 1,
        id,
        name: 'Track',
        trackNumber,
    } as Song;
}

const songs = [track('1', 'B', 'x', 2), track('2', 'a', 'y', 3), track('3', 'B', 'x', 1)];
const ids = (items: Song[]) => items.map(({ id }) => id).join(',');

describe('local library sorting', () => {
    it('keeps stable title ties but reverses all album and track tie breakers for ratings', () => {
        expect(ids(sortSongList(songs, SongListSort.NAME, SortOrder.ASC))).toBe('2,1,3');
        expect(ids(sortSongList(songs, SongListSort.RATING, SortOrder.ASC))).toBe('2,3,1');
        expect(ids(sortSongList(songs, SongListSort.RATING, SortOrder.DESC))).toBe('1,3,2');
        expect(ids(songs)).toBe('1,2,3');
    });

    it('groups tracks added on the same local day before sorting by album', () => {
        const dated = songs.map((song, i) => ({
            ...song,
            createdAt: new Date(2025, 1, 1, i + 9).toISOString(),
        }));
        expect(ids(sortSongList(dated, SongListSort.RECENTLY_ADDED, SortOrder.ASC))).toBe('2,3,1');
    });

    it('respects repeated artist groups, original group order, and unmatched tracks', () => {
        expect(ids(sortSongsByFetchedOrder(songs, ['x', 'x'], LibraryItem.ALBUM_ARTIST))).toBe(
            '1,3,1,3,2',
        );
        expect(sortSongsByFetchedOrder(songs, [], LibraryItem.FOLDER)).toBe(songs);
    });

    it('uses a year when the date is absent, and sorts album and artist ties by ascending name', () => {
        const albums = [
            { name: 'Z', originalYear: 2020 },
            { name: 'a', originalYear: 2020 },
            { name: 'B', originalYear: 2010 },
        ] as Album[];
        const artists = [
            { albumCount: 2, name: 'Z' },
            { albumCount: 2, name: 'a' },
        ] as AlbumArtist[];
        expect(sortAlbumList(albums, AlbumListSort.RELEASE_DATE, SortOrder.DESC)).toEqual([
            albums[1],
            albums[0],
            albums[2],
        ]);
        expect(
            sortAlbumArtistList(artists, AlbumArtistListSort.ALBUM_COUNT, SortOrder.DESC),
        ).toEqual([artists[1], artists[0]]);
    });
});
