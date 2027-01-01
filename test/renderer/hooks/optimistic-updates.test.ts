import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import { queryKeys } from '/@/renderer/api/query-keys';
import {
    applyOptimisticUpdates,
    restoreQueryData,
} from '/@/renderer/features/shared/mutations/optimistic-updates';
import { LibraryItem } from '/@/shared/types/domain-types';

vi.mock('/@/renderer/components/item-list/helpers/item-list-infinite-loader', () => ({
    infiniteLoaderDataQueryKey: (server: string, type: LibraryItem) => [
        server,
        'item-list-infinite-loader',
        type,
    ],
}));

const args = (type: LibraryItem) => ({
    apiClientProps: { serverId: 's' },
    query: { id: ['a', 'b'], type },
});
const item = { id: 'a', userFavorite: false, userRating: 2 };
const other = { id: 'z' };

describe('optimistic library updates', () => {
    it.each([LibraryItem.SONG, LibraryItem.PLAYLIST_SONG, LibraryItem.QUEUE_SONG])(
        'updates and restores %s across song, album, playlist and home queries',
        (type) => {
            const client = new QueryClient();
            const detail = queryKeys.songs.detail('s', { id: 'a' });
            const album = queryKeys.albums.detail('s');
            const playlist = queryKeys.playlists.songList('s', 'p');
            const home = ['home', 'song'];
            client.setQueryData(detail, item);
            client.setQueryData(album, { songs: [item, other] });
            client.setQueryData(playlist, { items: [item, { id: 'b' }] });
            client.setQueryData(home, { pages: [{ items: [item] }] });
            client.setQueryData(queryKeys.songs.list('remote'), { items: [item] });
            const patch = { userFavorite: true };
            const updated = { ...item, ...patch };
            const previous = applyOptimisticUpdates(client, args(type), patch);
            expect(previous).toHaveLength(4);
            expect(client.getQueryData(detail)).toEqual(updated);
            expect(client.getQueryData(album)).toEqual({ songs: [updated, other] });
            expect(client.getQueryData(playlist)).toEqual({
                items: [updated, { id: 'b', ...patch }],
            });
            expect(client.getQueryData(home)).toEqual({ pages: [{ items: [updated] }] });
            expect(client.getQueryData(queryKeys.songs.list('remote'))).toEqual({ items: [item] });
            restoreQueryData(client, previous);
            expect(client.getQueryData(detail)).toEqual(item);
            expect(client.getQueryData(album)).toEqual({ songs: [item, other] });
        },
    );

    it('updates artist ratings in related artists, paged lists and virtual rows without losing metadata', () => {
        const client = new QueryClient();
        const info = queryKeys.albumArtists.info('s');
        const pages = queryKeys.albumArtists.infiniteList('s');
        const rows = ['s', 'item-list-infinite-loader', LibraryItem.ALBUM_ARTIST];
        client.setQueryData(info, { similarArtists: [item] });
        client.setQueryData(pages, { pageParams: [1], pages: [{ items: [item, other] }] });
        client.setQueryData(rows, { data: [null, item], pagesLoaded: { 1: true } });
        const patch = { userRating: 4 };
        const next = { ...item, ...patch };
        const previous = applyOptimisticUpdates(client, args(LibraryItem.ALBUM_ARTIST), patch);
        expect(client.getQueryData(info)).toEqual({ similarArtists: [next] });
        expect(client.getQueryData(pages)).toEqual({
            pageParams: [1],
            pages: [{ items: [next, other] }],
        });
        expect(client.getQueryData(rows)).toEqual({ data: [null, next], pagesLoaded: { 1: true } });
        restoreQueryData(client, previous);
        expect(client.getQueryData(rows)).toEqual({ data: [null, item], pagesLoaded: { 1: true } });
    });
});
