// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    enrich: vi.fn(),
    getCachedGenres: vi.fn(),
    getSongList: vi.fn(),
    getSongListCount: vi.fn(),
    links: {
        bilibili: false,
        externalLinks: true,
        kugou: false,
        kuwo: false,
        lastFM: false,
        listenBrainz: false,
        migu: false,
        musicBrainz: true,
        nativeSpotify: false,
        netease: true,
        qobuz: false,
        qqMusic: true,
        spotify: false,
    },
    localLibraryQuery: vi.fn(),
    pagination: 'paginated' as 'infinite' | 'paginated',
}));

vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        hostBridge: {
            localLibrary: {
                query: mocks.localLibraryQuery,
            },
            metadata: {
                enrich: mocks.enrich,
                getCachedGenres: mocks.getCachedGenres,
            },
        },
        runtimeInfo: { host: 'tauri', isWindows: true },
    }),
    isDesktop: () => true,
}));

vi.mock('/@/renderer/api', () => ({
    api: {
        controller: {
            getSongList: mocks.getSongList,
            getSongListCount: mocks.getSongListCount,
        },
    },
}));

vi.mock('/@/renderer/api/controller', () => ({
    controller: {
        getSongList: mocks.getSongList,
        getSongListCount: mocks.getSongListCount,
    },
}));

vi.mock('/@/renderer/context/list-context', () => ({
    useListContext: () => ({
        customFilters: undefined,
        pageKey: 'song',
        setItemCount: vi.fn(),
    }),
}));

vi.mock('/@/renderer/features/shared/components/library-list-view', async () => {
    const { default: LibraryList } =
        await import('/@/renderer/features/shared/components/library-list');
    return {
        LibraryFilterSidebar: () => null,
        LibraryList,
        useListQuery: (
            filters: Record<string, unknown>,
            overrideQuery?: Record<string, unknown>,
        ) => ({
            ...filters,
            ...overrideQuery,
        }),
    };
});

vi.mock('/@/renderer/features/songs/hooks/use-song-list-filters', () => ({
    useSongListFilters: () => ({ query: {} }),
}));

vi.mock('/@/renderer/features/songs/hooks/use-song-list-play-controls', () => ({
    useSongListPlayControls: () => ({}),
}));

vi.mock('/@/renderer/store', () => ({
    getServerById: () => ({ id: 'local-1', type: 'local' }),
    useCurrentServer: () => ({ id: 'local-1', type: 'local' }),
    useGeneralSettings: () => ({ enableGridMultiSelect: false }),
    useListSettings: () => ({
        display: 'table',
        grid: { itemGap: 'md', itemsPerRow: 5, itemsPerRowEnabled: false, size: 'default' },
        itemsPerPage: 100,
        pagination: mocks.pagination,
        table: { columns: [{ id: 'genre', width: 150 }] },
    }),
    usePlayerSong: () => undefined,
}));

vi.mock('/@/renderer/store/settings.store', () => ({
    useExternalLinks: () => mocks.links,
    useLastfmApiKey: () => '',
}));

vi.mock('/@/renderer/components/item-list/helpers/use-item-list-column-reorder', () => ({
    useItemListColumnReorder: () => ({ handleColumnReordered: vi.fn() }),
}));

vi.mock('/@/renderer/components/item-list/helpers/use-item-list-column-resize', () => ({
    useItemListColumnResize: () => ({ handleColumnResized: vi.fn() }),
}));

vi.mock('/@/renderer/components/item-list/helpers/use-item-list-scroll-persist', () => ({
    useItemListScrollPersist: () => ({ handleOnScrollEnd: vi.fn(), scrollOffset: 0 }),
}));

vi.mock('/@/renderer/components/item-list/item-list-pagination/use-item-list-pagination', () => ({
    useItemListPagination: () => ({ currentPage: 0, onChange: vi.fn() }),
}));

vi.mock('/@/renderer/components/item-list/item-list-pagination/item-list-pagination', () => ({
    ItemListWithPagination: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock('/@/renderer/components/item-list/item-table-list/item-table-list', () => ({
    ItemTableList: ({ data }: { data: Array<Song | undefined> }) => (
        <div data-testid="song-table">
            {data.filter(Boolean).map((song) => (
                <SongRowProbe key={song!.id} song={song!} />
            ))}
        </div>
    ),
}));

vi.mock('/@/renderer/components/item-list/item-table-list/item-table-list-column', () => ({
    ItemTableListColumn: () => null,
}));

vi.mock('/@/renderer/components/item-list/item-detail-list/item-detail-list', () => ({
    ItemDetailList: () => null,
}));

vi.mock('/@/renderer/components/item-list/item-grid-list/item-grid-list', () => ({
    ItemGridList: () => null,
}));

vi.mock('/@/shared/components/spinner/spinner', () => ({
    Spinner: () => <div data-testid="spinner" />,
}));

import {
    clearSongGenreCache,
    useSongGenres,
} from '/@/renderer/features/metadata-enrichment/song-genre-cache';
import { SongListContent } from '/@/renderer/features/songs/components/song-list-content';
import { LibraryItem, ServerType, Song } from '/@/shared/types/domain-types';
import { ListPaginationType } from '/@/shared/types/types';

function makeSong(id: string, name: string, genres: string[] = []): Song {
    return {
        _itemType: LibraryItem.SONG,
        _serverId: 'local-1',
        _serverType: ServerType.LOCAL,
        album: 'Album',
        albumArtistName: 'Artist',
        albumArtists: [],
        albumId: 'al-1',
        artistName: 'Artist',
        artists: [],
        bitDepth: null,
        bitRate: 320,
        blurHash: null,
        bpm: null,
        channels: 2,
        codec: 'flac',
        comment: null,
        compilation: false,
        container: 'flac',
        createdAt: '2026-01-01T00:00:00Z',
        date: null,
        discNumber: 1,
        discSubtitle: null,
        duration: 200_000,
        explicitStatus: null,
        folderId: null,
        gain: null,
        genres: genres.map((g) => ({
            _itemType: LibraryItem.GENRE,
            _serverId: 'local-1',
            _serverType: ServerType.LOCAL,
            albumCount: null,
            id: g,
            imageId: null,
            imageUrl: null,
            name: g,
            songCount: null,
        })),
        id,
        imageId: null,
        imageUrl: null,
        lastPlayedAt: null,
        libraryId: null,
        libraryName: null,
        lyrics: null,
        mbzAlbumId: null,
        mbzAlbumType: null,
        mbzRecordingId: null,
        mbzReleaseGroupId: null,
        mbzTrackId: null,
        missing: false,
        name,
        originalDate: null,
        originalYear: null,
        participants: null,
        path: `/music/${id}.flac`,
        peak: null,
        playCount: 0,
        releaseDate: null,
        releaseYear: 2023,
        sampleRate: 44100,
        size: 1000,
        sortName: name,
        tags: null,
        thumbHash: null,
        trackNumber: 1,
        trackSubtitle: null,
        updatedAt: '2026-01-01T00:00:00Z',
        userFavorite: false,
        userRating: null,
        year: 2023,
    };
}

function SongRowProbe({ song }: { song: Song }) {
    const cached = useSongGenres(!song.genres?.length ? song : undefined);
    const genres = song.genres?.length ? song.genres : cached;
    return (
        <div data-testid={`song-${song.id}`}>
            <span>{song.name}</span>
            <span>{genres.map((g) => g.name).join(', ')}</span>
        </div>
    );
}

describe('SongListContent batch genre enrichment', () => {
    beforeEach(() => {
        clearSongGenreCache();
        mocks.enrich.mockReset();
        mocks.getCachedGenres.mockReset();
        mocks.getSongList.mockReset();
        mocks.getSongListCount.mockReset();
        mocks.localLibraryQuery.mockReset();
        mocks.localLibraryQuery.mockResolvedValue({ updatedCount: 1 });
        mocks.pagination = ListPaginationType.PAGINATED;
    });

    afterEach(() => {
        cleanup();
    });

    it.each([ListPaginationType.PAGINATED, ListPaginationType.INFINITE])(
        'hydrates cached genres and runs background batch enrichment in %s song list',
        async (mode) => {
            mocks.pagination = mode;
            const songs = [
                makeSong('s1', 'Has Genre', ['Folk']),
                makeSong('s2', 'From Cache'),
                makeSong('s3', 'Needs Enrich'),
            ];
            mocks.getSongListCount.mockResolvedValue(songs.length);
            mocks.getSongList.mockResolvedValue({
                items: songs,
                startIndex: 0,
                totalRecordCount: 3,
            });
            mocks.getCachedGenres.mockResolvedValue({ items: [['City Pop'], []] });
            mocks.enrich.mockResolvedValue({
                description: null,
                discNumber: null,
                fieldSources: { genres: 'wy' },
                fromCache: false,
                genres: ['Indie Rock'],
                imageUrl: null,
                mbzId: null,
                platformIds: {},
                recordLabel: null,
                releaseDate: null,
                sourcePlatform: 'wy',
                trackCount: null,
                trackNumber: null,
                trackNumbers: {},
                year: null,
            });

            const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
            render(
                <MemoryRouter>
                    <QueryClientProvider client={qc}>
                        <SongListContent />
                    </QueryClientProvider>
                </MemoryRouter>,
            );

            await waitFor(() => {
                expect(screen.getByTestId('song-s1').textContent).toContain('Folk');
                expect(screen.getByTestId('song-s2').textContent).toContain('City Pop');
                expect(screen.getByTestId('song-s3').textContent).toContain('Indie Rock');
            });

            expect(mocks.getCachedGenres).toHaveBeenCalledTimes(1);
            expect(mocks.enrich).toHaveBeenCalledTimes(1);
            expect(mocks.enrich).toHaveBeenCalledWith(
                expect.objectContaining({
                    entityType: 'song',
                    missingFields: ['genres'],
                    name: 'Needs Enrich',
                }),
            );
            await waitFor(() => {
                expect(mocks.localLibraryQuery).toHaveBeenCalledWith(
                    'local-1',
                    'backfillGenresBatch',
                    {
                        items: [{ genres: ['City Pop'], trackId: 's2' }],
                    },
                );
                expect(mocks.localLibraryQuery).toHaveBeenCalledWith(
                    'local-1',
                    'backfillGenresBatch',
                    {
                        items: [{ genres: ['Indie Rock'], trackId: 's3' }],
                    },
                );
            });
            expect(mocks.localLibraryQuery).toHaveBeenCalledTimes(2);
        },
    );
});
