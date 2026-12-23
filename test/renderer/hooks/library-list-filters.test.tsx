// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useAlbumListFilters } from '/@/renderer/features/albums/hooks/use-album-list-filters';
import { usePlaylistSongListFilters } from '/@/renderer/features/playlists/hooks/use-playlist-song-list-filters';
import {
    applyClientSideSongFilters,
    songFilterOptions,
} from '/@/renderer/features/playlists/song-filters';
import { useSortByFilter } from '/@/renderer/features/shared/hooks/use-sort-by-filter';
import { useSortOrderFilter } from '/@/renderer/features/shared/hooks/use-sort-order-filter';
import { useSongListFilters } from '/@/renderer/features/songs/hooks/use-song-list-filters';
import { Song, SongListSort, SortOrder } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

vi.mock('/@/renderer/store', () => ({ useCurrentServer: () => ({ id: 's' }) }));
vi.mock('/@/renderer/store/app.store', () => ({
    useAppStore: (select: (state: object) => unknown) => select({ artistIdsMode: 'or' }),
    useAppStoreActions: () => ({}),
}));
const persist = vi.hoisted(() => vi.fn());
vi.mock('/@/renderer/features/shared/hooks/use-list-filter-persistence', () => ({
    useListFilterPersistence: () => ({ getFilter: vi.fn(), setFilter: persist }),
}));

function wrapper({ children }: { children: ReactNode }) {
    return (
        <MemoryRouter
            initialEntries={[
                '/?favorite=false&artistIds=a&artistIds=b&searchTerm=x&albumArtistIds=c&compilation=true',
            ]}
        >
            {children}
        </MemoryRouter>
    );
}

afterEach(cleanup);

describe('library filter URLs', () => {
    it('writes both sort settings to the URL and persisted preferences', () => {
        const { result } = renderHook(
            () => ({
                ...useSortByFilter<SongListSort>(SongListSort.NAME, ItemListKey.SONG),
                ...useSortOrderFilter(SortOrder.ASC, ItemListKey.SONG),
            }),
            { wrapper },
        );
        act(() => result.current.setSortBy(SongListSort.ALBUM));
        act(() => result.current.setSortOrder(SortOrder.DESC));
        expect(result.current).toMatchObject({
            sortBy: SongListSort.ALBUM,
            sortOrder: SortOrder.DESC,
        });
        expect(persist).toHaveBeenCalledWith('sortBy', SongListSort.ALBUM);
        expect(persist).toHaveBeenCalledWith('sortOrder', SortOrder.DESC);
    });

    it('merges album tags and clears only album filters and search', () => {
        const { result } = renderHook(() => useAlbumListFilters(), { wrapper });
        expect(result.current.query).toMatchObject({
            artistIds: ['a', 'b'],
            compilation: true,
            favorite: false,
        });
        act(() => result.current.setCustom({ first: 'x', second: 'y' }));
        act(() => result.current.setCustom({ first: null, third: false }));
        expect(result.current.query._custom).toEqual({ second: 'y', third: false });
        act(() => result.current.clear());
        expect(result.current.query.searchTerm).toBeUndefined();
        expect(result.current.query.compilation).toBeUndefined();
    });

    it('supports song custom updater callbacks and drops empty objects', () => {
        const { result } = renderHook(() => useSongListFilters(), { wrapper });
        act(() => result.current.setCustom({ GenreIds: 'a' }));
        act(() => result.current.setCustom((prev) => ({ ...prev, IncludeItemTypes: 'Audio' })));
        expect(result.current.query._custom).toEqual({ GenreIds: 'a', IncludeItemTypes: 'Audio' });
        act(() => result.current.setCustom({}));
        expect(result.current.query._custom).toBeUndefined();
    });

    it('preserves playlist search and store match modes when clearing facets', () => {
        const { result } = renderHook(() => usePlaylistSongListFilters(), { wrapper });
        expect(result.current.query.albumArtistIds).toEqual(['c']);
        act(() => result.current.clear());
        expect(result.current.query.albumArtistIds).toBeUndefined();
        expect(result.current.query).toMatchObject({
            artistIdsMode: 'or',
            searchTerm: 'x',
            sortBy: SongListSort.ID,
        });
    });
});

describe('playlist filter choices', () => {
    const artist = (id: string) => ({ id, imageUrl: null, name: id });
    const songs = [
        {
            artists: [artist('b'), artist('a')],
            genres: [artist('rock')],
            releaseYear: 1999,
            userFavorite: true,
            userRating: 1,
        },
        {
            artists: [artist('a')],
            genres: [artist('rock')],
            releaseYear: 2000,
            userFavorite: true,
            userRating: 0,
        },
        {
            artists: [artist('c')],
            genres: [artist('pop')],
            releaseYear: 2001,
            userFavorite: false,
            userRating: null,
        },
    ] as Song[];
    const query = { artistIds: ['b'], genreIds: ['rock'] };
    const filtered = applyClientSideSongFilters(songs, query);

    it('only restricts the current facet in multi-select AND mode', () => {
        expect(filtered).toEqual([songs[0]]);
        expect(
            songFilterOptions(songs, filtered, query, 'artists', 'multi').map(
                (option) => option.songCount,
            ),
        ).toEqual([1, 1]);
        const choices = songFilterOptions(songs, filtered, query, 'artists', 'single');
        expect(choices.map((option) => [option.value, option.songCount])).toEqual([
            ['a', 2],
            ['b', 1],
        ]);
        expect(
            songFilterOptions(
                songs,
                filtered,
                { ...query, artistIdsMode: 'or' },
                'artists',
                'multi',
            ),
        ).toEqual(choices);
    });

    it('combines ID matching, years, and negative boolean filters', () => {
        expect(applyClientSideSongFilters(songs, { artistIds: ['a', 'b'], maxYear: 1999 })).toEqual(
            [songs[0]],
        );
        expect(
            applyClientSideSongFilters(songs, {
                artistIds: ['a', 'c'],
                artistIdsMode: 'or',
                favorite: false,
                hasRating: false,
                minYear: 2000,
            }),
        ).toEqual([songs[2]]);
    });
});
