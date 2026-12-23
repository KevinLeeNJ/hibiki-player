// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LocalController } from '/@/renderer/api/local/local-controller';
import { relatedArtists } from '/@/renderer/features/artists/api/related-artists';
import { useArtistTopSongs } from '/@/renderer/features/artists/api/use-artist-top-songs';
import { ServerType } from '/@/shared/types/domain-types';

const mocks = vi.hoisted(() => ({
    controller: { getSongList: vi.fn(), getTopSongs: vi.fn() },
    query: vi.fn(),
    server: vi.fn(),
}));

vi.mock('/@/renderer/api', () => ({ api: { controller: mocks.controller } }));
vi.mock('/@/renderer/api/controller', () => ({ controller: mocks.controller }));
vi.mock('/@/renderer/store', () => ({ getServerById: vi.fn() }));
vi.mock('/@/renderer/store/auth.store', () => ({ useCurrentServer: mocks.server }));
vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({ hostBridge: { localLibrary: { query: mocks.query } } }),
}));

afterEach(() => {
    cleanup();
    vi.resetAllMocks();
});

function renderTopSongs(type: ServerType) {
    const client = new QueryClient();
    mocks.server.mockReturnValue({ id: 'lib', type });
    return renderHook(() => useArtistTopSongs('a', 'Artist'), {
        wrapper: ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
    }).result;
}

describe('artist detail', () => {
    it('uses one local ranking keyed by artist ID and maps related artist covers', async () => {
        mocks.controller.getTopSongs.mockImplementation(LocalController.getTopSongs);
        mocks.query.mockResolvedValueOnce({
            items: [
                {
                    albumArtistName: 'Artist',
                    artistName: 'Artist',
                    createdAt: 1,
                    genres: [],
                    id: 'song',
                    title: 'Track',
                },
            ],
        });
        const result = renderTopSongs(ServerType.LOCAL);
        await waitFor(() => expect(result.current.songs[0]?.id).toBe('song'));
        expect(mocks.query).toHaveBeenCalledTimes(1);
        expect(mocks.query).toHaveBeenCalledWith('lib', 'getTopSongs', {
            artist: 'Artist',
            artistId: 'a',
            limit: 25,
        });
        expect(result.current.canSwitch).toBe(false);
        mocks.query.mockResolvedValueOnce({
            items: [{ coverId: 'cover', id: 'b', name: 'Guest' }],
        });
        const info = await LocalController.getAlbumArtistInfo?.({
            apiClientProps: { server: null, serverId: 'lib' },
            query: { id: 'a', limit: 3 },
        });
        expect(mocks.query).toHaveBeenLastCalledWith('lib', 'getRelatedArtists', {
            id: 'a',
            limit: 3,
        });
        expect(info?.similarArtists?.[0]).toMatchObject({ id: 'b', imageId: 'cover' });
    });

    it.each([ServerType.NAVIDROME, ServerType.SUBSONIC, ServerType.JELLYFIN])(
        'shows personal songs when the preferred %s ranking is unavailable',
        async (type) => {
            mocks.controller.getTopSongs.mockImplementation(async ({ query }) => {
                if (query.type === 'community') throw new Error('unsupported');
                return { items: [{ id: 'played' }] };
            });
            const result = renderTopSongs(type);
            await waitFor(() => expect(result.current.songs[0]?.id).toBe('played'));
            expect(result.current.canSwitch).toBe(false);
            expect(mocks.controller.getSongList).not.toHaveBeenCalled();
        },
    );

    it('falls back to library tracks only when both charts are empty', async () => {
        mocks.controller.getTopSongs.mockResolvedValue({ items: [] });
        mocks.controller.getSongList.mockResolvedValue({ items: [{ id: 'track' }] });
        const result = renderTopSongs(ServerType.SUBSONIC);
        await waitFor(() => expect(result.current.songs[0]?.id).toBe('track'));
        expect(mocks.controller.getSongList.mock.calls[0][0].query).toMatchObject({
            artistIds: ['a'],
            sortBy: 'playCount',
            sortOrder: 'DESC',
        });
    });

    it('uses unique album credits when recommendations contain no usable IDs', () => {
        const credit = (id: string) => ({
            id,
            imageId: null,
            imageUrl: null,
            name: id,
            userFavorite: false,
            userRating: null,
        });
        const albums = [{ albumArtists: [credit('a'), credit('b')], artists: [credit('b')] }];
        expect(relatedArtists('a', [credit('a'), credit('-1')], albums)).toEqual([credit('b')]);
        expect(relatedArtists('a', [credit('c')], albums)).toEqual([credit('c')]);
    });
});
