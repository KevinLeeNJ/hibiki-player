import { beforeEach, describe, expect, it, vi } from 'vitest';

import { JellyfinController } from '/@/renderer/api/jellyfin/jellyfin-controller';
import { SubsonicController } from '/@/renderer/api/subsonic/subsonic-controller';
import {
    AlbumArtistListSort,
    AlbumListSort,
    ArtistListSort,
    ServerType,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';

const { albumArtists, artists, genre, search, ss } = vi.hoisted(() => ({
    albumArtists: vi.fn(),
    artists: vi.fn(),
    genre: vi.fn(),
    search: vi.fn(),
    ss: vi.fn(),
}));
vi.mock('/@/renderer/api/jellyfin/jellyfin-api', () => ({
    jfApiClient: () => ({ getAlbumArtistList: albumArtists, getArtistList: artists }),
}));
vi.mock('/@/renderer/api/subsonic/subsonic-api', () => ({ ssApiClient: ss }));
vi.mock('/@/renderer/store/auth.store', () => ({}));
vi.mock('/@/renderer/store/player.store', () => ({}));
vi.mock('/@/renderer/features/player/components/audio-players', () => ({}));
vi.mock('/@/renderer/utils', () => ({}));
vi.mock('/@/renderer/utils/logger', () => ({ logger: {} }));

const props = (type: ServerType) => ({
    server: {
        credential: '',
        id: 's',
        name: 'test',
        type,
        url: '',
        userId: 'u',
        username: 'listener',
    },
    serverId: 's',
    signal: new AbortController().signal,
});
const query = { musicFolderId: ['first', 'second'], searchTerm: 'piano', sortOrder: SortOrder.ASC };
const apiClientProps = props(ServerType.SUBSONIC);

beforeEach(() => {
    vi.resetAllMocks();
    ss.mockReturnValue({ getSongsByGenre: genre, search3: search });
});

describe.each(['song', 'album'] as const)('Subsonic %s search', (kind) => {
    const count = () =>
        kind === 'song'
            ? SubsonicController.getSongListCount({
                  apiClientProps,
                  query: { ...query, sortBy: SongListSort.NAME },
              })
            : SubsonicController.getAlbumListCount({
                  apiClientProps,
                  query: { ...query, sortBy: AlbumListSort.NAME },
              });
    const page = (length: number) => ({
        body: { searchResult3: { [kind]: Array(length).fill({}) } },
        status: 200,
    });
    it.each([
        [500, 0],
        [500, 31],
        [0, 0],
    ])('counts pages %i + %i', async (first, tail) => {
        search.mockResolvedValueOnce(page(first)).mockResolvedValueOnce(page(tail));
        expect(await count()).toBe(first + tail);
        expect(search).toHaveBeenCalledTimes(first ? 2 : 1);
        search.mock.calls.forEach(([args], index) => {
            expect(ss.mock.calls[index][0].signal).toBe(apiClientProps.signal);
            expect(args.query).toEqual({
                albumCount: kind === 'album' ? 500 : 0,
                albumOffset: kind === 'album' ? index * 500 : 0,
                artistCount: 0,
                artistOffset: 0,
                musicFolderId: 'first',
                query: 'piano',
                songCount: kind === 'song' ? 500 : 0,
                songOffset: kind === 'song' ? index * 500 : 0,
            });
        });
    });

    it('keeps the requested page and unknown total', async () => {
        search.mockResolvedValue({ body: {}, status: 200 });
        const paging = { ...query, limit: 20, startIndex: 40 };
        const result =
            kind === 'song'
                ? await SubsonicController.getSongList({
                      apiClientProps,
                      query: { ...paging, sortBy: SongListSort.NAME },
                  })
                : await SubsonicController.getAlbumList({
                      apiClientProps,
                      query: { ...paging, sortBy: AlbumListSort.NAME },
                  });
        expect(result).toEqual({ items: [], startIndex: 40, totalRecordCount: null });
        expect(search.mock.calls[0][0].query).toMatchObject({
            [kind + 'Count']: 20,
            [kind + 'Offset']: 40,
        });
    });

    it('rejects failed or cancelled pages without another request', async () => {
        search.mockResolvedValueOnce(page(500)).mockResolvedValueOnce({ status: 403 });
        await expect(count()).rejects.toThrow('Failed to get ' + kind + ' list count');
        const abort = new DOMException('cancelled', 'AbortError');
        search.mockRejectedValueOnce(abort);
        await expect(count()).rejects.toBe(abort);
        expect(search).toHaveBeenCalledTimes(3);
    });
});

it.each([false, true])(
    'keeps sparse probes and tail paging for song count (genre %s)',
    async (byGenre) => {
        const request = byGenre ? genre : search;
        const pages = [1, 1, 0, 500, 8];
        request.mockImplementation(async () => ({
            body: {
                [byGenre ? 'songsByGenre' : 'searchResult3']: {
                    song: Array(pages.shift()).fill({}),
                },
            },
            status: 200,
        }));
        const total = await SubsonicController.getSongListCount({
            apiClientProps,
            query: {
                genreIds: byGenre ? ['rock'] : undefined,
                sortBy: SongListSort.NAME,
                sortOrder: SortOrder.ASC,
            },
        });
        expect(total).toBe(5508);
        expect(
            request.mock.calls.map(([{ query: q }]) => [
                q.offset ?? q.songOffset,
                q.count ?? q.songCount,
            ]),
        ).toEqual([
            [0, 1],
            [5000, 1],
            [10000, 1],
            [5000, 500],
            [5500, 500],
        ]);
    },
);

it.each([false, true])(
    'preserves Jellyfin artist endpoint, fields and totals (album artist %s)',
    async (album) => {
        const source = album ? albumArtists : artists;
        const args = { apiClientProps: props(ServerType.JELLYFIN) };
        const paging = { ...query, favorite: false, limit: 5, startIndex: 10 };
        const load = () =>
            album
                ? JellyfinController.getAlbumArtistList({
                      ...args,
                      query: { ...paging, sortBy: AlbumArtistListSort.NAME },
                  })
                : JellyfinController.getArtistList({
                      ...args,
                      query: { ...paging, sortBy: ArtistListSort.NAME },
                  });
        source.mockResolvedValueOnce({
            body: { Items: [{ Id: 'a', Name: 'Artist', RunTimeTicks: 0 }], TotalRecordCount: 41 },
            status: 200,
        });
        expect(await load()).toMatchObject({
            items: [{ id: 'a', name: 'Artist' }],
            startIndex: 10,
            totalRecordCount: 41,
        });
        const sent = source.mock.calls[0][0].query;
        expect(sent).toMatchObject({
            Limit: 5,
            ParentId: 'first',
            SearchTerm: 'piano',
            StartIndex: 10,
            UserId: 'u',
        });
        if (album) expect(sent.IsFavorite).toBe(false);
        else expect(sent).not.toHaveProperty('IsFavorite');
        source.mockResolvedValueOnce({ status: 403 });
        await expect(load()).rejects.toThrow('Failed to get album artist list');
        expect(source).toHaveBeenCalledTimes(2);
        expect(album ? artists : albumArtists).not.toHaveBeenCalled();
    },
);

it('preserves direct albums before artist albums and skips failed lookups', async () => {
    const getAlbum = vi.fn(async ({ query: { id } }) => {
        const song = [{ contentType: 'audio/mp3', id, title: id }];
        return id === 'gone' ? { status: 404 } : { body: { album: { song } }, status: 200 };
    });
    const getArtist = vi.fn(async ({ query: { id } }) =>
        id === 'gone'
            ? { status: 404 }
            : { body: { artist: { album: [{ id: 42 }] } }, status: 200 },
    );
    ss.mockReturnValue({ getAlbum, getArtist });
    const args = {
        apiClientProps,
        query: {
            albumArtistIds: ['artist', 'gone'],
            albumIds: ['direct', 'gone'],
            artistIds: ['ignored'],
            sortBy: SongListSort.NAME,
            sortOrder: SortOrder.ASC,
            startIndex: 0,
        },
    };
    const page = await SubsonicController.getSongList(args);
    expect(page.items.map((song) => song.id)).toEqual(['direct', '42']);
    expect(getArtist.mock.calls.map(([args]) => args.query.id)).toEqual(['artist', 'gone']);
    expect(getAlbum.mock.calls.map(([args]) => args.query.id)).toEqual(['direct', 'gone', '42']);
    expect(await SubsonicController.getSongListCount(args)).toBe(page.totalRecordCount);
});

it('applies year bounds before genre and accepts a server supplied album count', async () => {
    const getAlbumList2 = vi.fn().mockResolvedValue({
        body: { albumList2: { album: [] } },
        headers: new Headers({ 'x-total-count': '179' }),
        status: 200,
    });
    ss.mockReturnValue({ getAlbumList2 });
    const sort = { sortBy: AlbumListSort.NAME, sortOrder: SortOrder.ASC };
    const args = {
        apiClientProps,
        query: { ...sort, genreIds: ['pop'], maxYear: 2020, startIndex: 0 },
    };
    await SubsonicController.getAlbumList(args);
    expect(await SubsonicController.getAlbumListCount(args)).toBe(179);
    for (const [{ query }] of getAlbumList2.mock.calls) {
        expect(query).toMatchObject({ fromYear: 0, genre: 'pop', toYear: 2020, type: 'byYear' });
    }
});
