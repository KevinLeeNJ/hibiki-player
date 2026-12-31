// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { GenreListContent } from '/@/renderer/features/genres/components/genre-list-content';

const fixture = vi.hoisted(() => ({ count: 0, searchTerm: '' }));
vi.mock('/@/renderer/api', () => ({ api: { controller: { getGenreList: vi.fn() } } }));
vi.mock('/@/renderer/store', () => ({
    useCurrentServer: () => ({ id: 'library', type: 'local' }),
    useListSettings: () => ({}),
}));
vi.mock('/@/renderer/features/genres/api/genres-api', () => ({
    genresQueries: {
        listCount: () => ({ queryFn: async () => fixture.count, queryKey: ['genres'] }),
    },
}));
vi.mock('/@/renderer/features/genres/hooks/use-genre-list-filters', () => ({
    useGenreListFilters: () => ({ query: { searchTerm: fixture.searchTerm } }),
}));
vi.mock('/@/renderer/features/recommendation/recommendation-client', () => ({
    getRecommendationGenres: async () => [],
}));
vi.mock('/@/renderer/features/shared/components/library-list-view', () => ({
    LibraryList: () => 'genre list',
}));
vi.mock('/@/renderer/features/settings/utils/open-settings-modal', () => ({
    openSettingsModal: vi.fn(),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('/@/shared/components/spinner/spinner', () => ({ Spinner: () => null }));
vi.mock('/@/shared/components/icon/icon', () => ({ Icon: () => null }));
vi.mock('/@/shared/components/button/button', () => ({ Button: () => null }));
vi.mock('/@/shared/components/center/center', () => ({
    Center: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('/@/shared/components/stack/stack', () => ({
    Stack: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('/@/shared/components/text/text', () => ({
    Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));

afterEach(cleanup);
it.each([
    [1, '', 'genre list'],
    [0, 'missing', 'genre list'],
    [0, '', 'genreUi.emptyTitle'],
] as const)('uses the library count %i for filter "%s"', async (count, searchTerm, expected) => {
    Object.assign(fixture, { count, searchTerm });
    const client = new QueryClient();
    render(
        <QueryClientProvider client={client}>
            <GenreListContent />
        </QueryClientProvider>,
    );
    await act(async () => {
        await vi.waitFor(() => expect(client.isFetching()).toBe(0));
    });
    await screen.findByText(expected);
    expect(client.getQueryData(['genres'])).toBe(count);
    expect(screen.getByText(expected)).toBeTruthy();
});
