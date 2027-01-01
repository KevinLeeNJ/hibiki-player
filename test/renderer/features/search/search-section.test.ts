import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import { searchQueries } from '/@/renderer/features/search/api/search-api';

const search = vi.hoisted(() => vi.fn());
vi.mock('/@/renderer/api', () => ({ api: { controller: { search } } }));

describe('command palette section pagination', () => {
    it.each(['albumArtists', 'albums', 'songs'] as const)(
        'requests only %s and stops at the first short page',
        async (section) => {
            const options = searchQueries.section({
                enabled: true,
                searchTerm: 'abc',
                section,
                serverId: 'server',
            });
            expect(options.queryKey).toEqual(['server', 'search', 'infiniteList', section, 'abc']);
            const observer = new InfiniteQueryObserver(new QueryClient(), options);
            const empty = { albumArtists: [], albums: [], songs: [] };
            search
                .mockResolvedValueOnce({ ...empty, [section]: [1, 2, 3, 4] })
                .mockResolvedValueOnce(empty);
            await observer.refetch();
            expect(observer.getCurrentResult().hasNextPage).toBe(true);
            expect((await observer.fetchNextPage()).hasNextPage).toBe(false);
            expect(search.mock.lastCall?.[0].query).toEqual({
                albumArtistLimit: section === 'albumArtists' ? 4 : 0,
                albumArtistStartIndex: section === 'albumArtists' ? 4 : 0,
                albumLimit: section === 'albums' ? 4 : 0,
                albumStartIndex: section === 'albums' ? 4 : 0,
                query: 'abc',
                songLimit: section === 'songs' ? 4 : 0,
                songStartIndex: section === 'songs' ? 4 : 0,
            });
            observer.destroy();
        },
    );
});
