import { beforeEach, expect, it, vi } from 'vitest';

import { NavidromeController as nd } from '/@/renderer/api/navidrome/navidrome-controller';
import {
    AlbumArtistListSort,
    ArtistListSort,
    LibraryItem,
    ServerType,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';
import { ServerFeature } from '/@/shared/types/features-types';

const read = vi.hoisted(() => vi.fn());
vi.mock('/@/renderer/api/navidrome/navidrome-api', () => ({
    ndApiClient: () => ({ getAlbumArtistList: read, getSongList: read, getTagList: read }),
}));
vi.mock('/@/renderer/api/subsonic/subsonic-api', () => ({ ssApiClient: vi.fn() }));
vi.mock('/@/renderer/store/auth.store', () => ({}));
vi.mock('/@/renderer/store/player.store', () => ({}));
vi.mock('/@/renderer/features/player/components/audio-players', () => ({}));
vi.mock('/@/renderer/utils', () => ({}));
vi.mock('/@/renderer/utils/logger', () => ({ logger: {} }));
const server = {
    credential: '',
    id: 's',
    name: 'test',
    type: ServerType.NAVIDROME,
    url: '',
    userId: 'u',
    username: 'listener',
};
const apiClientProps = {
    server: { ...server, features: { [ServerFeature.BFR]: [1], [ServerFeature.TAGS]: [1] } },
    serverId: 's',
};
const query = { musicFolderId: 'folder', sortOrder: SortOrder.DESC, startIndex: 7 };
const response = (data: unknown[] = []) => ({
    body: { data, headers: new Headers({ 'x-total-count': '15' }) },
    status: 200,
});
beforeEach(() => read.mockReset().mockResolvedValue(response()));
it('keeps role precedence, filters and paging for album artists and artists', async () => {
    const filters = { ...query, _custom: { role: 'guest' }, limit: 2 };
    const result = await nd.getAlbumArtistList({
        apiClientProps,
        query: { ...filters, sortBy: AlbumArtistListSort.NAME },
    });
    await nd.getArtistList({
        apiClientProps,
        query: { ...filters, role: 'composer', sortBy: ArtistListSort.NAME },
    });
    await nd.getArtistList({
        apiClientProps: { ...apiClientProps, server },
        query: { ...query, sortBy: ArtistListSort.NAME },
    });
    expect(result).toEqual({ items: [], startIndex: 7, totalRecordCount: 15 });
    expect(read.mock.calls.map(([{ query }]) => query)).toMatchObject([
        {
            _end: 9,
            _order: 'DESC',
            _sort: 'name',
            _start: 7,
            library_id: ['folder'],
            missing: false,
            role: 'albumartist',
        },
        { missing: false, role: 'guest' },
        { role: undefined },
    ]);
});
it.each([0, 500, 501])(
    'batches %i album ids without changing totals or unbounded ranges',
    async (n) => {
        const albumIds = Array.from({ length: n }, (_, i) => String(i));
        const result = await nd.getSongList({
            apiClientProps,
            query: { ...query, albumIds, sortBy: SongListSort.NAME },
        });
        expect(result.totalRecordCount).toBe(n > 500 ? 30 : 15);
        expect(read.mock.calls.flatMap(([{ query }]) => query.album_id)).toEqual(albumIds);
        expect(read.mock.calls[0][0].query).toMatchObject({ _end: 6, _sort: 'title', _start: 7 });
    },
);
it('keeps numeric order inside tag groups and rejects failed reads', async () => {
    read.mockResolvedValueOnce(
        response(['10', '2'].map((id) => ({ id, tagName: 'mood', tagValue: id }))),
    );
    const result = await nd.getTagList!({ apiClientProps, query: { type: LibraryItem.SONG } });
    expect(result.tags).toMatchObject([{ name: 'mood', options: [{ id: '2' }, { id: '10' }] }]);
    read.mockResolvedValueOnce({ status: 403 });
    await expect(
        nd.getSongList({ apiClientProps, query: { ...query, sortBy: SongListSort.NAME } }),
    ).rejects.toThrow('Failed to get song list');
});
