// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ItemDetailList } from '/@/renderer/components/item-list/item-detail-list/item-detail-list';
import { DetailGenres } from '/@/renderer/features/albums/components/detail-metadata';
import { ExpandedAlbumListItem } from '/@/renderer/features/albums/components/expanded-album-list-item';
import AlbumDetailRoute from '/@/renderer/features/albums/routes/album-detail-route';
import { SharedFullscreenPlayerMetadata } from '/@/renderer/features/player/components/shared-full-screen-player-metadata';
import { AppRoute } from '/@/renderer/router/routes';
import { Album, LibraryItem, ServerType, Song } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

const mocks = vi.hoisted(() => ({
    addToQueueByData: vi.fn(),
    addToQueueByFetch: vi.fn(),
    albumDetail: vi.fn(),
    controller: {
        getAlbumDetail: vi.fn(),
        getAlbumList: vi.fn(),
        getAlbumRadio: vi.fn(),
        getSongList: vi.fn(),
    },
    setFavorite: vi.fn(),
    setRating: vi.fn(),
}));

vi.mock('react-i18next', () => ({
    initReactI18next: { init: () => {}, type: '3rdParty' },
    useTranslation: () => ({
        t: (key: string, opts?: { count?: number }) =>
            opts?.count !== undefined ? `${key}:${opts.count}` : key,
    }),
}));

vi.mock('/@/renderer/api', () => ({ api: { controller: mocks.controller } }));
vi.mock('/@/renderer/api/controller', () => ({ controller: mocks.controller }));

vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        hostBridge: {
            streaming: {
                albumDetail: mocks.albumDetail,
            },
        },
        runtimeInfo: undefined,
    }),
    isDesktop: () => true,
}));

vi.mock('/@/renderer/features/player/context/player-context', () => ({
    useIsPlayerFetching: () => false,
    usePlayer: () => ({
        addToQueueByData: mocks.addToQueueByData,
        addToQueueByFetch: mocks.addToQueueByFetch,
    }),
}));

vi.mock('/@/renderer/features/shared/hooks/use-set-favorite', () => ({
    useSetFavorite: () => mocks.setFavorite,
}));
vi.mock('/@/renderer/features/shared/hooks/use-set-rating', () => ({
    useSetRating: () => mocks.setRating,
}));

vi.mock('/@/renderer/features/albums/components/album-infinite-carousel', () => ({
    AlbumInfiniteCarousel: () => {
        throw new Error('AlbumInfiniteCarousel must NOT mount for online albums');
    },
}));

vi.mock('/@/renderer/components/item-list/item-table-list/item-table-list', () => ({
    ItemTableList: ({ data }: { data: Song[] }) => (
        <div data-testid="album-songs-table">
            {data.map((song) => (
                <span key={song.id}>{song.name}</span>
            ))}
        </div>
    ),
}));

vi.mock('/@/renderer/features/metadata-enrichment/use-metadata-enrichment', () => ({
    toSongAnchorHints: () => [],
    useEnrichedAlbum: () => ({ data: null, imageUrl: undefined }),
}));

vi.mock('/@/renderer/components/item-image/item-image', () => ({
    ItemImage: () => <img alt="album" />,
    useItemImageUrl: ({ imageUrl }: { imageUrl?: null | string }) => imageUrl ?? undefined,
}));

vi.mock('/@/renderer/features/shared/components/library-header', () => ({
    LibraryHeader: ({ children, title }: { children: ReactNode; title: string }) => (
        <div>
            <h1>{title}</h1>
            {children}
        </div>
    ),
    LibraryHeaderMenu: ({
        onAlbumRadio,
        onFavorite,
        onPlay,
        onRating,
    }: {
        onAlbumRadio?: () => void;
        onFavorite?: () => void;
        onPlay: () => void;
        onRating?: () => void;
    }) => (
        <div>
            <button onClick={() => onPlay()} type="button">
                Play Album
            </button>
            <span
                data-has-fav={String(Boolean(onFavorite))}
                data-has-radio={String(Boolean(onAlbumRadio))}
                data-has-rating={String(Boolean(onRating))}
            />
        </div>
    ),
}));

vi.mock('react-window', () => ({
    List: ({
        rowComponent: RowComponent,
        rowCount,
        rowProps,
    }: {
        rowComponent: (props: any) => ReactNode;
        rowCount: number;
        rowProps: Record<string, unknown>;
    }) => (
        <div data-testid="virtual-list">
            {Array.from({ length: rowCount }).map((_, index) => (
                <RowComponent index={index} key={index} style={{}} {...rowProps} />
            ))}
        </div>
    ),
    useDynamicRowHeight: () => ({
        getAverageRowHeight: () => 300,
        getRowHeight: () => 300,
        observeRowElements: () => () => undefined,
        setRowHeight: vi.fn(),
    }),
    useListRef: () => ({ current: null }),
}));

vi.mock('/@/renderer/hooks', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/hooks')>();
    return {
        ...actual,
        useFastAverageColor: () => ({
            background: '#111111',
            colorId: 'online:wy:album:18905',
            isLoading: false,
        }),
    };
});

vi.mock('/@/renderer/store/ambient-backdrop.store', () => ({
    isDefaultPlaceholderImageUrl: () => false,
    useAmbientBackdropStore: () => vi.fn(),
}));

const onlinePlayerSong: Partial<Song> = {
    _itemType: LibraryItem.SONG,
    _serverId: 'online:wy',
    _serverType: ServerType.LOCAL,
    album: 'Single Track Without AlbumId',
    albumId: '',
    artistName: 'Unknown',
    artists: [
        {
            id: '',
            imageId: null,
            imageUrl: null,
            name: 'NoId Artist',
            userFavorite: false,
            userRating: null,
        },
    ],
    duration: 200_000,
    genres: [],
    id: 'online:wy:77',
    name: 'Track 77',
};

vi.mock('/@/renderer/components/native-scroll-area/native-scroll-area', () => ({
    NativeScrollArea: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock('/@/renderer/store', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/store')>();
    return {
        ...actual,
        useAlbumBackground: () => ({ albumBackground: false }),
        useCurrentServer: () => ({ id: 'local-1', type: 'local' }),
        useCurrentServerId: () => 'local-1',
        useFullScreenPlayerStore: () => ({
            playerItemAlignment: 'left',
            titleDisplayType: 'default',
            titleLineCount: 2,
        }),
        useGeneralSettings: () => ({
            playerItems: [
                { disabled: false, id: 'title' },
                { disabled: false, id: 'artist' },
                { disabled: false, id: 'album' },
            ],
        }),
        useLastfmApiKey: () => '',
        useOnlineSearchSettings: () => ({ enabled: true, platforms: ['wy', 'tx'] }),
        usePlayerSong: () => onlinePlayerSong,
        useSettingsStore: (selector: (s: any) => any) =>
            selector({
                hotkeys: { bindings: { localSearch: { hotkey: '' } } },
                lists: {
                    album: {
                        detail: {
                            columns: [
                                { id: 'trackNumber', width: 40 },
                                { id: 'name', width: 200 },
                                { id: 'duration', width: 80 },
                            ],
                            enableAlternateRowColors: false,
                            enableHorizontalBorders: false,
                            enableRowHoverHighlight: true,
                            enableVerticalBorders: false,
                            size: 'default',
                        },
                    },
                    albumDetail: {
                        table: {
                            autoFitColumns: false,
                            columns: [{ id: 'title', width: 100 }],
                            size: 'default',
                        },
                    },
                },
            }),
        useShowFavorites: () => true,
        useShowRatings: () => true,
    };
});

vi.mock('/@/renderer/store/settings.store', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/store/settings.store')>();
    return {
        ...actual,
        useArtistRadioCount: () => 20,
        useExternalLinks: () => ({ externalLinks: false }),
        usePlayButtonBehavior: () => 'now',
        useSettingsStore: (selector: (s: any) => any) =>
            selector({
                hotkeys: { bindings: { localSearch: { hotkey: '' } } },
                lists: {
                    album: {
                        detail: {
                            columns: [
                                { id: 'trackNumber', width: 40 },
                                { id: 'name', width: 200 },
                                { id: 'duration', width: 80 },
                            ],
                            enableAlternateRowColors: false,
                            enableHorizontalBorders: false,
                            enableRowHoverHighlight: true,
                            enableVerticalBorders: false,
                            size: 'default',
                        },
                    },
                    albumDetail: {
                        table: {
                            autoFitColumns: false,
                            columns: [{ id: 'title', width: 100 }],
                            size: 'default',
                        },
                    },
                },
            }),
    };
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
});

function stubMatchMedia() {
    vi.stubGlobal('matchMedia', () => ({
        addEventListener: vi.fn(),
        matches: false,
        removeEventListener: vi.fn(),
    }));
    vi.stubGlobal(
        'ResizeObserver',
        class {
            disconnect = vi.fn();
            observe = vi.fn();
            unobserve = vi.fn();
        },
    );
}

describe('Online album detail and empty-id route guards', () => {
    it('renders online AlbumDetailRoute shell immediately while streaming.albumDetail is pending', () => {
        stubMatchMedia();
        mocks.albumDetail.mockImplementation(() => new Promise(() => {}));

        const initialAlbum: Album = {
            _itemType: LibraryItem.ALBUM,
            _serverId: 'online:wy',
            _serverType: ServerType.LOCAL,
            albumArtistName: 'Jay Chou',
            albumArtists: [
                {
                    id: 'online:wy:artist:6452',
                    imageId: null,
                    imageUrl: null,
                    name: 'Jay Chou',
                    userFavorite: false,
                    userRating: null,
                },
            ],
            artists: [],
            blurHash: null,
            comment: null,
            createdAt: new Date(0).toISOString(),
            discs: null,
            dominantColor: null,
            duration: null,
            explicitStatus: null,
            gain: null,
            genres: [],
            id: 'online:wy:album:18905',
            imageId: null,
            imageUrl: 'https://wy.example/fantasy.jpg',
            isCompilation: false,
            lastPlayedAt: null,
            mbzId: null,
            mbzReleaseGroupId: null,
            missing: false,
            name: 'Fantasy',
            originalDate: null,
            originalYear: 2001,
            participants: null,
            peak: null,
            playCount: null,
            ratedAt: null,
            recordLabels: [],
            releaseDate: '2001-09-14',
            releaseType: 'Album',
            releaseTypes: ['Album'],
            releaseYear: 2001,
            size: null,
            songCount: null,
            songs: [],
            sortName: 'Fantasy',
            starredAt: null,
            tags: null,
            thumbHash: null,
            trackYearRange: null,
            updatedAt: new Date(0).toISOString(),
            userFavorite: false,
            userRating: null,
            version: null,
        };

        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <MantineProvider>
                <QueryClientProvider client={client}>
                    <MemoryRouter
                        initialEntries={[
                            {
                                pathname: '/library/albums/online:wy:album:18905',
                                state: { item: initialAlbum },
                            },
                        ]}
                    >
                        <Routes>
                            <Route
                                element={<AlbumDetailRoute />}
                                path={AppRoute.LIBRARY_ALBUMS_DETAIL}
                            />
                        </Routes>
                    </MemoryRouter>
                </QueryClientProvider>
            </MantineProvider>,
        );

        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Fantasy');
        expect(screen.getByText('Play Album')).toBeDefined();
        expect(screen.queryByTestId('album-songs-table')).toBeNull();
    });

    it('renders online AlbumDetailRoute via streaming.albumDetail and queues via addToQueueByData', async () => {
        stubMatchMedia();
        mocks.albumDetail.mockResolvedValue({
            album: {
                artistIds: ['6452'],
                artists: ['Jay Chou'],
                coverUrl: 'https://wy.example/fantasy.jpg',
                description: 'Iconic 2001 release',
                durationMs: 270_000,
                genres: ['Mandopop'],
                id: '18905',
                name: 'Fantasy',
                platform: 'wy',
                recordLabel: 'Alfa Music',
                releaseDate: '2001-09-14',
                releaseType: 'Album',
                songCount: 1,
                webUrl: null,
                year: 2001,
            },
            errors: [],
            songs: [
                {
                    album: 'Fantasy',
                    albumId: '18905',
                    artistIds: ['6452'],
                    artists: ['Jay Chou'],
                    cleanTitle: 'Simple Love',
                    coverUrl: 'https://wy.example/fantasy.jpg',
                    durationMs: 270_000,
                    extra: {},
                    id: '186016',
                    pageCount: null,
                    platform: 'wy',
                    qualities: [],
                    title: 'Simple Love',
                    trackNumber: 2,
                    webUrl: null,
                    year: 2001,
                },
            ],
        });

        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <MantineProvider>
                <QueryClientProvider client={client}>
                    <MemoryRouter initialEntries={['/library/albums/online:wy:album:18905']}>
                        <Routes>
                            <Route
                                element={<AlbumDetailRoute />}
                                path={AppRoute.LIBRARY_ALBUMS_DETAIL}
                            />
                        </Routes>
                    </MemoryRouter>
                </QueryClientProvider>
            </MantineProvider>,
        );

        await waitFor(() => {
            expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Fantasy');
        });
        expect(screen.getByText('Iconic 2001 release')).toBeDefined();
        expect(screen.getByText('Mandopop')).toBeDefined();
        expect(screen.getByTestId('album-songs-table').textContent).toContain('Simple Love');

        fireEvent.click(screen.getByText('Play Album'));
        expect(mocks.addToQueueByData).toHaveBeenCalledTimes(1);
        expect(mocks.addToQueueByFetch).not.toHaveBeenCalled();
        expect(mocks.controller.getAlbumDetail).not.toHaveBeenCalled();
        expect(mocks.controller.getAlbumRadio).not.toHaveBeenCalled();
        expect(mocks.controller.getAlbumList).not.toHaveBeenCalled();
    });

    it('guards DetailGenres and SharedFullscreenPlayerMetadata when genre.id, artist.id, or albumId is empty', () => {
        stubMatchMedia();
        render(
            <MantineProvider>
                <MemoryRouter>
                    <DetailGenres fallback={['City Pop']} genres={[]} styles={{}} />
                    <SharedFullscreenPlayerMetadata />
                </MemoryRouter>
            </MantineProvider>,
        );

        expect(screen.getByText('City Pop')).toBeDefined();
        expect(screen.getByText('NoId Artist')).toBeDefined();
        expect(screen.getByText('Single Track Without AlbumId')).toBeDefined();
        expect(screen.queryAllByRole('link')).toHaveLength(0);
    });

    it('renders ItemDetailList and ExpandedAlbumListItem for online albums without firing local queries', async () => {
        stubMatchMedia();
        mocks.albumDetail.mockResolvedValue({
            album: {
                artistIds: ['6452'],
                artists: ['Jay Chou'],
                coverUrl: 'https://wy.example/fantasy.jpg',
                description: null,
                durationMs: 270_000,
                genres: ['Mandopop', 'Pop'],
                id: '18905',
                name: 'Fantasy',
                platform: 'wy',
                recordLabel: null,
                releaseDate: '2001-09-14',
                releaseType: 'Album',
                songCount: 1,
                webUrl: null,
                year: 2001,
            },
            errors: [],
            songs: [
                {
                    album: 'Fantasy',
                    albumId: '18905',
                    artistIds: ['6452'],
                    artists: ['Jay Chou'],
                    cleanTitle: 'Simple Love',
                    coverUrl: 'https://wy.example/fantasy.jpg',
                    durationMs: 270_000,
                    extra: {},
                    id: '186016',
                    pageCount: null,
                    platform: 'wy',
                    qualities: [],
                    title: 'Simple Love',
                    trackNumber: 2,
                    webUrl: null,
                    year: 2001,
                },
            ],
        });

        const onlineAlbum: Album = {
            _itemType: LibraryItem.ALBUM,
            _serverId: 'online:wy',
            _serverType: ServerType.LOCAL,
            albumArtistName: 'Jay Chou',
            albumArtists: [
                {
                    id: 'online:wy:artist:6452',
                    imageId: null,
                    imageUrl: null,
                    name: 'Jay Chou',
                    userFavorite: false,
                    userRating: null,
                },
            ],
            artists: [],
            blurHash: null,
            comment: null,
            createdAt: new Date(0).toISOString(),
            discs: null,
            dominantColor: null,
            duration: 270_000,
            explicitStatus: null,
            gain: null,
            genres: [
                {
                    _itemType: LibraryItem.GENRE,
                    _serverId: 'online:wy',
                    _serverType: ServerType.LOCAL,
                    albumCount: null,
                    id: '',
                    imageId: null,
                    imageUrl: null,
                    name: 'Mandopop',
                    songCount: null,
                },
                {
                    _itemType: LibraryItem.GENRE,
                    _serverId: 'online:wy',
                    _serverType: ServerType.LOCAL,
                    albumCount: null,
                    id: '',
                    imageId: null,
                    imageUrl: null,
                    name: 'Pop',
                    songCount: null,
                },
            ],
            id: 'online:wy:album:18905',
            imageId: null,
            imageUrl: 'https://wy.example/fantasy.jpg',
            isCompilation: false,
            lastPlayedAt: null,
            mbzId: null,
            mbzReleaseGroupId: null,
            missing: false,
            name: 'Fantasy',
            originalDate: null,
            originalYear: 2001,
            participants: null,
            peak: null,
            playCount: null,
            ratedAt: null,
            recordLabels: [],
            releaseDate: '2001-09-14',
            releaseType: 'Album',
            releaseTypes: ['Album'],
            releaseYear: 2001,
            size: null,
            songCount: 1,
            sortName: 'Fantasy',
            starredAt: null,
            tags: null,
            thumbHash: null,
            trackYearRange: null,
            updatedAt: new Date(0).toISOString(),
            userFavorite: false,
            userRating: null,
            version: null,
        };

        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <MantineProvider>
                <QueryClientProvider client={client}>
                    <MemoryRouter>
                        <ItemDetailList items={[onlineAlbum]} listKey={ItemListKey.ALBUM} />
                    </MemoryRouter>
                </QueryClientProvider>
            </MantineProvider>,
        );

        await waitFor(() => {
            expect(screen.getByText('Simple Love')).toBeDefined();
        });
        expect(screen.getByText('Mandopop')).toBeDefined();
        expect(screen.getByText('Pop')).toBeDefined();
        expect(mocks.controller.getSongList).not.toHaveBeenCalled();

        cleanup();
        render(
            <MantineProvider>
                <QueryClientProvider client={client}>
                    <MemoryRouter>
                        <ExpandedAlbumListItem item={onlineAlbum as never} />
                    </MemoryRouter>
                </QueryClientProvider>
            </MantineProvider>,
        );

        await waitFor(() => {
            expect(screen.getByText('Simple Love')).toBeDefined();
        });
        expect(mocks.controller.getAlbumDetail).not.toHaveBeenCalled();
    });
});
