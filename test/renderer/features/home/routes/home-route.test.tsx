// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { React?: typeof React }).React = React;

import HomeRoute from '/@/renderer/features/home/routes/home-route';
import { Album, Genre, LibraryItem, Playlist, ServerType } from '/@/shared/types/domain-types';
import { Platform, Play } from '/@/shared/types/types';

const mocks = vi.hoisted(() => ({
    addToQueueByData: vi.fn(),
    addToQueueByFetch: vi.fn(),
    getAlbumList: vi.fn(),
    getGenreList: vi.fn(),
    getPlaylistList: vi.fn(),
    getRandomSongList: vi.fn(),
    nativeScrollAreaPageHeader: vi.fn(),
}));

vi.mock('react-i18next', () => ({
    initReactI18next: { init: () => {}, type: '3rdParty' },
    useTranslation: () => ({
        t: (key: string) => key,
    }),
}));

vi.mock('/@/shared/components/tooltip/tooltip', () => {
    const Tooltip = ({ children }: { children: React.ReactNode }) => <>{children}</>;
    Tooltip.Group = ({ children }: { children: React.ReactNode }) => <>{children}</>;
    return { Tooltip };
});

vi.mock('/@/renderer/api', () => ({
    api: {
        controller: {
            getAlbumList: mocks.getAlbumList,
            getGenreList: mocks.getGenreList,
            getPlaylistList: mocks.getPlaylistList,
            getRandomSongList: mocks.getRandomSongList,
        },
    },
}));

vi.mock('/@/renderer/components/item-image/item-image', () => ({
    ItemImage: ({ id }: { id?: null | string }) => <div data-testid={`img-${id ?? 'none'}`} />,
    useItemImageUrl: ({ id }: { id?: string }) => (id ? `https://example.test/${id}` : undefined),
}));

vi.mock('/@/renderer/components/native-scroll-area/native-scroll-area', () => ({
    NativeScrollArea: ({
        children,
        pageHeaderProps,
    }: {
        children: React.ReactNode;
        pageHeaderProps?: { children?: React.ReactElement<{ compact?: boolean }>; offset?: number };
    }) => {
        mocks.nativeScrollAreaPageHeader(pageHeaderProps);
        return <div>{children}</div>;
    },
}));

vi.mock('/@/renderer/features/shared/components/animated-page', () => ({
    AnimatedPage: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('/@/renderer/features/shared/components/library-header-bar', () => {
    const Bar = ({ children }: { children: React.ReactNode }) => <div>{children}</div>;
    Bar.Title = ({ children }: { children: React.ReactNode }) => <span>{children}</span>;
    return { LibraryHeaderBar: Bar };
});

vi.mock('/@/renderer/features/shared/components/page-error-boundary', () => ({
    PageErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('/@/renderer/hooks', () => ({
    useFastAverageColor: () => ({ background: '#38bdf8', colorId: 'test', isLight: false }),
}));

vi.mock('/@/renderer/features/player/context/player-context', () => ({
    useIsPlayerFetching: () => false,
    usePlayer: () => ({
        addToQueueByData: mocks.addToQueueByData,
        addToQueueByFetch: mocks.addToQueueByFetch,
    }),
}));

vi.mock('/@/renderer/store', () => ({
    HomeItem: {
        GENRES: 'genres',
        MOST_PLAYED: 'mostPlayed',
        PLAYLISTS: 'playlists',
        RANDOM: 'random',
        RECENTLY_ADDED: 'recentlyAdded',
        RECENTLY_PLAYED: 'recentlyPlayed',
        RECENTLY_RELEASED: 'recentlyReleased',
    },
    useCurrentServer: () => ({ id: 'srv-1', type: ServerType.NAVIDROME }),
    useCurrentServerId: () => 'srv-1',
    useHomeFeature: () => true,
    useHomeItems: () => [
        { disabled: false, id: 'recentlyPlayed' },
        { disabled: true, id: 'mostPlayed' },
        { disabled: false, id: 'playlists' },
        { disabled: false, id: 'genres' },
    ],
    useLocalRecommendationSettings: () => ({ enabled: false, mirrorUrl: '' }),
    usePlayerSong: () => ({
        albumArtistName: 'Aoi Takahashi',
        artistName: 'Aoi Takahashi',
        id: 'song-1',
        imageId: 'song-img-1',
        name: 'Midnight Neon Drive',
    }),
    useWindowSettings: () => ({ windowBarStyle: Platform.WINDOWS }),
}));

const sampleAlbum = {
    albumArtistName: 'Aoi Takahashi',
    genres: [{ id: 'g-1', name: 'City Pop' }],
    id: 'alb-1',
    imageId: 'img-alb-1',
    name: 'Tokyo Rain 1989',
    releaseYear: 2024,
} as unknown as Album;

const samplePlaylist = {
    id: 'pl-1',
    imageId: 'img-pl-1',
    name: 'Late Night Synth',
    owner: 'tester',
    songCount: 12,
} as unknown as Playlist;

const sampleGenre = {
    id: 'g-1',
    name: 'City Pop',
} as unknown as Genre;

describe('Liquid Glass HomeRoute', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getAlbumList.mockResolvedValue({
            items: [sampleAlbum],
            startIndex: 0,
            totalRecordCount: 1,
        });
        mocks.getPlaylistList.mockResolvedValue({
            items: [samplePlaylist],
            startIndex: 0,
            totalRecordCount: 1,
        });
        mocks.getGenreList.mockResolvedValue({
            items: [sampleGenre],
            startIndex: 0,
            totalRecordCount: 1,
        });
    });

    afterEach(() => {
        cleanup();
    });

    it('renders Liquid Glass header, hero spotlight, enabled shelves, and triggers playback', async () => {
        const queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false } },
        });

        render(
            <QueryClientProvider client={queryClient}>
                <MemoryRouter>
                    <HomeRoute />
                </MemoryRouter>
            </QueryClientProvider>,
        );

        await waitFor(() => {
            expect(document.documentElement.dataset.liquidGlassHome).toBeUndefined();
            expect(screen.getByText('Midnight Neon Drive')).toBeTruthy();
            expect(screen.getByRole('heading', { name: 'Tokyo Rain 1989' })).toBeTruthy();
            expect(screen.getByRole('heading', { name: 'page.home.recentlyPlayed' })).toBeTruthy();
            expect(screen.getByRole('heading', { name: 'page.home.playlists' })).toBeTruthy();
        });

        // Disabled home item should not render
        expect(screen.queryByRole('heading', { name: 'page.home.mostPlayed' })).toBeNull();

        // Clicking hero play button should queue the featured album
        const heroPlayBtn = screen.getByRole('button', { name: 'player.play' });
        fireEvent.click(heroPlayBtn);

        expect(mocks.addToQueueByFetch).toHaveBeenCalledWith(
            'srv-1',
            ['alb-1'],
            LibraryItem.ALBUM,
            Play.NOW,
        );

        // Clicking shelf album play orb should also queue the album
        const shelfPlayBtn = screen.getByRole('button', { name: 'Play Tokyo Rain 1989' });
        fireEvent.click(shelfPlayBtn);

        expect(mocks.addToQueueByFetch).toHaveBeenCalledTimes(2);

        const lastPageHeaderProps = mocks.nativeScrollAreaPageHeader.mock.calls.at(-1)?.[0];
        expect(lastPageHeaderProps?.offset).toBe(96);
        expect(lastPageHeaderProps?.children?.props?.compact).toBe(true);
    });
});
