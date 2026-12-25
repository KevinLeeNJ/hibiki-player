// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ReactNode } from 'react';
import { generatePath, MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import AlbumListRoute from '/@/renderer/features/albums/routes/album-list-route';
import {
    isSameEntityId,
    mergeSongs,
    parseOnlineArtistId,
} from '/@/renderer/features/artists/api/merge-streaming';
import { AlbumArtistGridCarousel } from '/@/renderer/features/artists/components/album-artist-grid-carousel';
import { groupAlbumsByReleaseType } from '/@/renderer/features/artists/hooks/use-artist-albums-grouped';
import AlbumArtistDetailFavoriteSongsListRoute from '/@/renderer/features/artists/routes/album-artist-detail-favorite-songs-list-route';
import AlbumArtistDetailRoute from '/@/renderer/features/artists/routes/album-artist-detail-route';
import AlbumArtistDetailTopSongsListRoute from '/@/renderer/features/artists/routes/album-artist-detail-top-songs-list-route';
import SongListRoute from '/@/renderer/features/songs/routes/song-list-route';
import { AppRoute } from '/@/renderer/router/routes';
import { Album, AlbumArtist, LibraryItem, ServerType, Song } from '/@/shared/types/domain-types';

const mocks = vi.hoisted(() => ({
    addToQueueByData: vi.fn(),
    addToQueueByFetch: vi.fn(),
    addToQueueByListQuery: vi.fn(),
    artistAlbums: vi.fn(),
    artistDetail: vi.fn(),
    artistTopSongs: vi.fn(),
    controller: {
        getAlbumArtistDetail: vi.fn(),
        getAlbumArtistInfo: vi.fn(),
        getAlbumDetail: vi.fn(),
        getAlbumList: vi.fn(),
        getAlbumListCount: vi.fn(),
        getFavoriteSongs: vi.fn(),
        getSongList: vi.fn(),
        getSongListCount: vi.fn(),
        getTopSongs: vi.fn(),
    },
    localQuery: vi.fn(),
    relatedArtists: vi.fn(),
}));

vi.mock('react-i18next', () => ({
    initReactI18next: { init: () => {}, type: '3rdParty' },
    useTranslation: () => ({
        t: (key: string, opts?: { title?: string }) => (opts?.title ? `${key}:${opts.title}` : key),
    }),
}));

vi.mock('/@/renderer/api', () => ({ api: { controller: mocks.controller } }));
vi.mock('/@/renderer/api/controller', () => ({ controller: mocks.controller }));

vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        hostBridge: {
            localLibrary: { query: mocks.localQuery },
            streaming: {
                artistAlbums: mocks.artistAlbums,
                artistDetail: mocks.artistDetail,
                artistTopSongs: mocks.artistTopSongs,
                relatedArtists: mocks.relatedArtists,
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
        addToQueueByListQuery: mocks.addToQueueByListQuery,
    }),
}));

vi.mock('/@/renderer/features/songs/components/song-list-content', () => ({
    SongListContent: () => {
        throw new Error('SongListContent must NOT be rendered for online artist routes');
    },
}));

vi.mock('/@/renderer/store/ambient-backdrop.store', () => ({
    isDefaultPlaceholderImageUrl: () => false,
    useAmbientBackdropStore: () => vi.fn(),
}));

vi.mock('/@/renderer/hooks', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/hooks')>();
    return {
        ...actual,
        useContainerQuery: () => ({
            is2xl: false,
            is3xl: false,
            isCalculated: true,
            isLg: true,
            isMd: true,
            isSm: true,
            isXl: false,
            isXs: true,
            ref: { current: null },
        }),
    };
});

vi.mock('/@/renderer/components/native-scroll-area/native-scroll-area', () => ({
    NativeScrollArea: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock('/@/renderer/store', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/store')>();
    const tableConfig = {
        autoFitColumns: false,
        columns: [],
        enableAlternateRowColors: false,
        enableHeader: true,
        enableHorizontalBorders: false,
        enableRowHoverHighlight: true,
        enableVerticalBorders: false,
        size: 'default' as const,
    };
    return {
        ...actual,
        useAppStore: (selector: (s: any) => any) =>
            actual.useAppStore((s: any) =>
                selector({
                    ...s,
                    actions: {
                        ...s.actions,
                        setAlbumArtistDetailFavoriteSongsSort: vi.fn(),
                        setAlbumArtistDetailGroupingType: vi.fn(),
                        setAlbumArtistDetailSort: vi.fn(),
                    },
                    albumArtistDetailFavoriteSongsSort: { sortBy: 'name', sortOrder: 'ASC' },
                    albumArtistDetailSort: {
                        groupingType: 'primary',
                        sortBy: 'releaseDate',
                        sortOrder: 'DESC',
                    },
                }),
            ),
        useArtistBackground: () => ({ artistBackground: false }),
        useCurrentServer: () => ({ id: 'local-1', type: 'local' }),
        useCurrentServerId: () => 'local-1',
        useLastfmApiKey: () => '',
        useListSettings: () => ({
            display: 'grid',
            grid: { itemGap: 'sm', itemsPerRow: 4, itemsPerRowEnabled: false, size: 'default' },
            itemsPerPage: 50,
            pagination: 'infinite',
            table: tableConfig,
        }),
        useOnlineSearchSettings: () => ({ enabled: true, platforms: ['wy', 'tx'] }),
        usePlayerSong: () => undefined,
        useSettingsStore: (selector: (s: any) => any) =>
            selector({
                hotkeys: { bindings: { localSearch: { hotkey: '' } } },
                lists: {
                    album: { table: tableConfig },
                    albumArtist: { table: tableConfig },
                    song: { table: tableConfig },
                },
                onlineSearch: { enabled: true, platforms: ['wy', 'tx'] },
            }),
        useShowFavorites: () => true,
        useShowRatings: () => true,
    };
});

vi.mock('/@/renderer/store/auth.store', () => ({
    useCurrentServer: () => ({ id: 'local-1', type: 'local' }),
}));

vi.mock('/@/renderer/store/settings.store', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/store/settings.store')>();
    return {
        ...actual,
        useArtistItems: () => [
            { disabled: false, id: 'biography' },
            { disabled: false, id: 'recentAlbums' },
            { disabled: false, id: 'similarArtists' },
            { disabled: false, id: 'topSongs' },
            { disabled: false, id: 'favoriteSongs' },
        ],
        useArtistRadioCount: () => 20,
        useArtistReleaseTypeItems: () => [
            { disabled: false, id: 'releaseTypeAlbum' },
            { disabled: false, id: 'releaseTypeEp' },
            { disabled: false, id: 'releaseTypeSingle' },
            { disabled: false, id: 'appearsOn' },
        ],
        useExternalLinks: () => ({ externalLinks: false }),
        useLastfmApiKey: () => '',
        useOnlineSearchSettings: () => ({ enabled: true, platforms: ['wy', 'tx'] }),
        usePlayButtonBehavior: () => 'now',
        useSettingsStore: (selector: (s: any) => any) =>
            selector({
                hotkeys: { bindings: { localSearch: { hotkey: '' } } },
                lists: {
                    album: { table: { columns: [], size: 'default' } },
                    song: { table: { columns: [], size: 'default' } },
                },
            }),
    };
});

vi.mock('/@/renderer/components/grid-carousel/grid-carousel-v2', () => ({
    GridCarousel: ({
        cards,
        title,
    }: {
        cards: Array<{ content: ReactNode; id: string }>;
        title: ReactNode;
    }) => (
        <div data-testid="grid-carousel">
            <div>{title}</div>
            {cards.map((c) => (
                <div key={c.id}>{c.content}</div>
            ))}
        </div>
    ),
    GridCarouselSkeletonFallback: () => <div>loading</div>,
}));

vi.mock('/@/renderer/components/item-list/item-grid-list/item-grid-list', () => ({
    ItemGridList: ({ data }: { data: Album[] }) => (
        <div data-testid="discography-grid">
            {data.map((album) => (
                <span key={album.id}>{album.name}</span>
            ))}
        </div>
    ),
}));

vi.mock('/@/renderer/features/artists/components/artist-song-table', () => ({
    ArtistSongTable: ({ songs }: { songs: Array<{ id: string; name: string }> }) => (
        <div data-testid="artist-song-table">
            {songs.map((song) => (
                <span key={song.id}>{song.name}</span>
            ))}
        </div>
    ),
}));

vi.mock('/@/renderer/features/metadata-enrichment/use-metadata-enrichment', () => ({
    toSongAnchorHints: () => [],
    useEnrichedArtist: () => ({ data: null, imageUrl: undefined }),
    useEnrichedEntityImage: () => ({
        enrichedImageUrl: undefined,
        isExternalFirst: false,
    }),
}));

vi.mock('/@/renderer/components/item-image/item-image', () => ({
    ItemImage: ({ src }: { src?: string }) => <img alt="item" src={src ?? ''} />,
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
        onFavorite,
        onPlay,
        onRating,
    }: {
        onFavorite?: () => void;
        onPlay: () => void;
        onRating?: () => void;
    }) => (
        <div>
            <button onClick={() => onPlay()} type="button">
                Play Artist
            </button>
            <span
                data-has-fav={String(Boolean(onFavorite))}
                data-has-rating={String(Boolean(onRating))}
            />
        </div>
    ),
}));

vi.mock('/@/renderer/features/shared/components/library-header-bar', () => {
    const PlayButton = ({
        ids,
        listQuery,
        songs,
    }: {
        ids?: string[];
        listQuery?: unknown;
        songs?: unknown[];
    }) => (
        <button
            data-has-ids={String(Boolean(ids?.length))}
            data-has-list-query={String(Boolean(listQuery))}
            data-song-count={String(songs?.length ?? 0)}
            type="button"
        >
            HeaderPlay
        </button>
    );
    return {
        LibraryHeaderBar: Object.assign(
            ({ children }: { children: ReactNode }) => <div>{children}</div>,
            {
                Badge: ({ children }: { children: ReactNode }) => <span>{children}</span>,
                PlayButton,
                Title: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
            },
        ),
    };
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
});

function renderWithQuery(ui: ReactNode, initialEntries: string[] = ['/']) {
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
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    });
    return render(
        <MantineProvider>
            <QueryClientProvider client={client}>
                <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
            </QueryClientProvider>
        </MantineProvider>,
    );
}

describe('Online artist navigation and error-free routes', () => {
    it('navigates directly from AlbumArtistGridCarousel to artist detail with state instead of search', () => {
        const onlineArtist: AlbumArtist = {
            _itemType: LibraryItem.ALBUM_ARTIST,
            _serverId: 'online:wy',
            _serverType: ServerType.LOCAL,
            albumCount: null,
            biography: null,
            blurHash: null,
            dominantColor: null,
            duration: null,
            genres: [],
            id: 'online:wy:artist:6452',
            imageId: null,
            imageUrl: 'https://wy.example/jay.jpg',
            lastPlayedAt: null,
            mbz: null,
            missing: null,
            name: 'Jay Chou',
            playCount: null,
            ratedAt: null,
            similarArtists: null,
            songCount: null,
            starredAt: null,
            thumbHash: null,
            userFavorite: false,
            userRating: null,
        };

        function DestinationProbe() {
            const loc = useLocation();
            return (
                <div data-testid="dest">
                    {loc.pathname}|{(loc.state as { item?: AlbumArtist })?.item?.name}
                </div>
            );
        }

        renderWithQuery(
            <Routes>
                <Route
                    element={<AlbumArtistGridCarousel data={[onlineArtist]} title="Related" />}
                    path="/"
                />
                <Route
                    element={<DestinationProbe />}
                    path={AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL}
                />
            </Routes>,
        );

        fireEvent.click(screen.getByText('Jay Chou'));
        expect(decodeURIComponent(screen.getByTestId('dest').textContent ?? '')).toBe(
            '/library/album-artists/online:wy:artist:6452|Jay Chou',
        );
    });

    it('renders AlbumArtistDetailRoute shell immediately while online artistDetail is pending', () => {
        mocks.artistDetail.mockImplementation(() => new Promise(() => {}));

        renderWithQuery(
            <Routes>
                <Route
                    element={<AlbumArtistDetailRoute />}
                    path={AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL}
                />
            </Routes>,
            ['/library/album-artists/online:wy:artist:0:Jay%20Chou'],
        );

        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Jay Chou');
        expect(screen.getByText('Play Artist')).toBeDefined();
    });

    it('renders AlbumArtistDetailRoute for online artist without firing local/server queries', async () => {
        mocks.artistDetail.mockResolvedValue({
            albumCount: 1,
            albums: [
                {
                    artistIds: ['6452'],
                    artists: ['Jay Chou'],
                    coverUrl: 'https://wy.example/fantasy.jpg',
                    description: null,
                    durationMs: null,
                    genres: [],
                    id: '18905',
                    name: 'Fantasy',
                    platform: 'wy',
                    recordLabel: null,
                    releaseDate: '2001-09-14',
                    releaseType: 'Album',
                    songCount: 10,
                    webUrl: null,
                    year: 2001,
                },
            ],
            artist: {
                id: '6452',
                imageUrl: 'https://wy.example/jay.jpg',
                name: 'Jay Chou',
                platform: 'wy',
                webUrl: null,
            },
            description: 'Mandopop artist bio',
            errors: [],
            genres: ['Mandopop'],
            platformIds: { wy: '6452' },
            relatedArtists: [],
            songCount: 1,
            topSongs: [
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

        renderWithQuery(
            <Routes>
                <Route
                    element={<AlbumArtistDetailRoute />}
                    path={AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL}
                />
            </Routes>,
            ['/library/album-artists/online:wy:artist:6452'],
        );

        await waitFor(() => {
            expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Jay Chou');
        });
        expect(screen.getByText('Mandopop artist bio')).toBeDefined();
        expect(screen.getByText('Simple Love')).toBeDefined();
        expect(screen.getByText('Fantasy')).toBeDefined();

        fireEvent.click(screen.getByText('Play Artist'));
        expect(mocks.addToQueueByData).toHaveBeenCalledTimes(1);
        expect(mocks.addToQueueByFetch).not.toHaveBeenCalled();
        expect(mocks.controller.getAlbumArtistDetail).not.toHaveBeenCalled();
        expect(mocks.controller.getAlbumList).not.toHaveBeenCalled();
        expect(mocks.controller.getSongList).not.toHaveBeenCalled();
        expect(mocks.controller.getFavoriteSongs).not.toHaveBeenCalled();
        expect(mocks.controller.getTopSongs).not.toHaveBeenCalled();
    });

    it('renders discography, songs, top-songs, and favorite-songs routes cleanly for online artists', async () => {
        mocks.artistDetail.mockResolvedValue({
            albumCount: 1,
            albums: [
                {
                    artistIds: [],
                    artists: ['AC/DC'],
                    coverUrl: null,
                    description: null,
                    durationMs: null,
                    genres: [],
                    id: 'alb-1',
                    name: 'Back In Black',
                    platform: 'wy',
                    recordLabel: null,
                    releaseDate: null,
                    releaseType: 'Album',
                    songCount: 10,
                    webUrl: null,
                    year: 1980,
                },
            ],
            artist: {
                id: 'lastfm:AC/DC',
                imageUrl: null,
                name: 'AC/DC',
                platform: 'wy',
                source: 'lastfm',
                webUrl: null,
            },
            description: null,
            errors: [],
            genres: ['Hard Rock'],
            platformIds: {},
            relatedArtists: [],
            songCount: 1,
            topSongs: [
                {
                    album: 'Back In Black',
                    albumId: 'alb-1',
                    artists: ['AC/DC'],
                    cleanTitle: 'Hells Bells',
                    coverUrl: null,
                    durationMs: 312_000,
                    extra: {},
                    id: 't1',
                    pageCount: null,
                    platform: 'wy',
                    qualities: [],
                    title: 'Hells Bells',
                    trackNumber: 1,
                    webUrl: null,
                    year: 1980,
                },
            ],
        });
        mocks.artistAlbums.mockResolvedValue({
            errors: [],
            items: [
                {
                    artistIds: [],
                    artists: ['AC/DC'],
                    coverUrl: null,
                    description: null,
                    durationMs: null,
                    genres: [],
                    id: 'alb-1',
                    name: 'Back In Black',
                    platform: 'wy',
                    recordLabel: null,
                    releaseDate: null,
                    releaseType: 'Album',
                    songCount: 10,
                    webUrl: null,
                    year: 1980,
                },
            ],
        });

        renderWithQuery(
            <Routes>
                <Route
                    element={<AlbumListRoute />}
                    path={AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_DISCOGRAPHY}
                />
                <Route
                    element={<SongListRoute />}
                    path={AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_SONGS}
                />
                <Route
                    element={<AlbumArtistDetailTopSongsListRoute />}
                    path={AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_TOP_SONGS}
                />
                <Route
                    element={<AlbumArtistDetailFavoriteSongsListRoute />}
                    path={AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_FAVORITE_SONGS}
                />
            </Routes>,
            ['/library/album-artists/online:wy:artist:lastfm:AC%2FDC/discography'],
        );

        await waitFor(() => {
            expect(screen.getByTestId('discography-grid').textContent).toContain('Back In Black');
        });
        expect(mocks.controller.getAlbumList).not.toHaveBeenCalled();

        cleanup();
        renderWithQuery(
            <Routes>
                <Route
                    element={<SongListRoute />}
                    path={AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_SONGS}
                />
            </Routes>,
            ['/library/album-artists/online:wy:artist:lastfm:AC%2FDC/songs'],
        );
        await waitFor(() => {
            expect(screen.getByTestId('artist-song-table').textContent).toContain('Hells Bells');
        });
        expect(mocks.controller.getSongList).not.toHaveBeenCalled();

        cleanup();
        renderWithQuery(
            <Routes>
                <Route
                    element={<AlbumArtistDetailFavoriteSongsListRoute />}
                    path={AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_FAVORITE_SONGS}
                />
            </Routes>,
            ['/library/album-artists/online:wy:artist:lastfm:AC%2FDC/favorite-songs'],
        );
        await waitFor(() => {
            expect(screen.getByTestId('artist-song-table').textContent).toBe('');
        });
        expect(mocks.controller.getFavoriteSongs).not.toHaveBeenCalled();
    });

    it('groups online artist albums by release type rather than misclassifying into appears-on', () => {
        const grouped = groupAlbumsByReleaseType(
            [
                {
                    albumArtistName: 'Jay Chou',
                    albumArtists: [{ id: 'online:tx:artist:0025NhlN2yWrP4', name: 'Jay Chou' }],
                    id: 'online:tx:album:abc',
                    name: 'Fantasy',
                    releaseType: 'Album',
                    releaseTypes: ['Album'],
                } as unknown as Album,
            ],
            'online:wy:artist:6452',
            'primary',
            'Jay Chou',
        );

        expect(grouped.album).toHaveLength(1);
        expect(grouped['appears-on']).toBeUndefined();
    });

    it('deduplicates artist top songs with local library items taking strict priority via mergeSongs', () => {
        const localSong = {
            _itemType: LibraryItem.SONG,
            _serverId: 'local-1',
            _serverType: ServerType.LOCAL,
            album: 'Fantasy',
            albumId: 'local-alb-1',
            artistName: 'Jay Chou',
            artists: [
                {
                    id: 'local-art-1',
                    imageId: null,
                    imageUrl: null,
                    name: 'Jay Chou',
                    userFavorite: false,
                    userRating: null,
                },
            ],
            duration: 270_000,
            id: 'local-song-1',
            name: 'Simple Love (Live)',
        } as unknown as Song;

        const merged = mergeSongs(
            [localSong],
            [
                {
                    album: 'Fantasy',
                    albumId: '18905',
                    artistIds: ['6452'],
                    artists: ['Jay Chou'],
                    cleanTitle: 'Simple Love',
                    coverUrl: null,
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
                {
                    album: 'Jay',
                    albumId: '18907',
                    artistIds: ['6452'],
                    artists: ['Jay Chou'],
                    cleanTitle: 'Sunny Day',
                    coverUrl: null,
                    durationMs: 269_000,
                    extra: {},
                    id: '186017',
                    pageCount: null,
                    platform: 'wy',
                    qualities: [],
                    title: 'Sunny Day',
                    trackNumber: 3,
                    webUrl: null,
                    year: 2003,
                },
            ],
            undefined,
            25,
        );

        expect(merged).toHaveLength(2);
        expect(merged[0].id).toBe('local-song-1');
        expect(merged[1].id).toBe('online:wy:186017');
    });

    it('renders 50%20Cent online artist route end-to-end through generatePath without losing percent literals', async () => {
        const artistId = 'online:wy:artist:0:50%2520Cent';
        expect(parseOnlineArtistId(artistId)).toEqual({
            name: '50%20Cent',
            platform: 'wy',
        });
        expect(
            isSameEntityId('online:wy:artist:0:50%2520Cent', 'online:wy:artist:0:50%20Cent'),
        ).toBe(true);

        mocks.artistDetail.mockResolvedValue({
            albumCount: 0,
            albums: [],
            artist: {
                id: '0:50%20Cent',
                imageUrl: null,
                name: '50%20Cent',
                platform: 'wy',
                webUrl: null,
            },
            description: null,
            errors: [],
            genres: [],
            platformIds: {},
            relatedArtists: [],
            songCount: 0,
            topSongs: [],
        });

        const path = generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
            albumArtistId: artistId,
        });
        renderWithQuery(
            <Routes>
                <Route
                    element={<AlbumArtistDetailRoute />}
                    path={AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL}
                />
            </Routes>,
            [path],
        );

        await waitFor(() => {
            expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('50%20Cent');
        });
        expect(mocks.artistDetail).toHaveBeenCalledWith(
            expect.objectContaining({
                name: '50%20Cent',
                platform: 'wy',
            }),
        );
    });
});
