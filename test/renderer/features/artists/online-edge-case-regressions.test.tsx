// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ReactNode } from 'react';
import { generatePath, HashRouter, MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    addToQueueByData: vi.fn(),
    addToQueueByFetch: vi.fn(),
    addToQueueByListQuery: vi.fn(),
    albumDetail: vi.fn(),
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
    enrich: vi.fn(),
    getCachedGenres: vi.fn(),
    localQuery: vi.fn(),
    playerSong: undefined as Song | undefined,
    relatedArtists: vi.fn(),
    writeTags: vi.fn(),
}));

vi.mock('react-i18next', () => ({
    initReactI18next: { init: () => {}, type: '3rdParty' },
    useTranslation: () => ({
        t: (key: string, opts?: { count?: number; title?: string }) =>
            opts?.title
                ? `${key}:${opts.title}`
                : opts?.count !== undefined
                  ? `${key}:${opts.count}`
                  : key,
    }),
}));

vi.mock('/@/renderer/api', () => ({ api: { controller: mocks.controller } }));
vi.mock('/@/renderer/api/controller', () => ({ controller: mocks.controller }));

vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        hostBridge: {
            localLibrary: { query: mocks.localQuery, writeTags: mocks.writeTags },
            metadata: {
                enrich: mocks.enrich,
                getCachedGenres: mocks.getCachedGenres,
            },
            streaming: {
                albumDetail: mocks.albumDetail,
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
        mediaNext: vi.fn(),
        mediaPrevious: vi.fn(),
        mediaTogglePlayPause: vi.fn(),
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
        columns: [{ id: 'title_combined', width: 200 }],
        enableAlternateRowColors: false,
        enableHeader: true,
        enableHorizontalBorders: false,
        enableRowHoverHighlight: true,
        enableVerticalBorders: false,
        size: 'default' as const,
    };
    return {
        ...actual,
        useAppStore: (selector: (s: never) => unknown) =>
            actual.useAppStore((s) =>
                selector({
                    ...s,
                    actions: {
                        ...s.actions,
                        setAlbumArtistDetailFavoriteSongsSort: vi.fn(),
                        setAlbumArtistDetailGroupingType: vi.fn(),
                        setAlbumArtistDetailSort: vi.fn(),
                    },
                    albumArtistDetailFavoriteSongsSort: {
                        sortBy: 'name' as never,
                        sortOrder: 'ASC' as never,
                    },
                    albumArtistDetailSort: {
                        groupingType: 'primary' as const,
                        sortBy: 'releaseDate' as never,
                        sortOrder: 'DESC' as never,
                    },
                } as never),
            ),
        useArtistBackground: () => ({ artistBackground: false }),
        useCurrentServer: () => ({ id: 'local-1', type: 'local' }),
        useCurrentServerId: () => 'local-1',
        useFullScreenPlayerStore: () => ({
            expanded: false,
            playerItemAlignment: 'left',
            titleDisplayType: 'default',
            titleLineCount: 2,
        }),
        useFullScreenPlayerStoreActions: () => ({ setStore: vi.fn() }),
        useGeneralSettings: () => ({
            playerItems: [
                { disabled: false, id: 'title' },
                { disabled: false, id: 'artist' },
                { disabled: false, id: 'album' },
                { disabled: false, id: 'genres' },
            ],
        }),
        useLastfmApiKey: () => '',
        useListSettings: () => ({
            detail: tableConfig,
            display: 'grid',
            grid: { itemGap: 'sm', itemsPerRow: 4, itemsPerRowEnabled: false, size: 'default' },
            itemsPerPage: 50,
            pagination: 'infinite',
            table: tableConfig,
        }),
        useOnlineSearchSettings: () => ({ enabled: true, platforms: ['wy', 'tx', 'bili'] }),
        usePlayerSong: () => mocks.playerSong,
        usePlayerStatus: () => 'paused',
        useSetFullScreenPlayerStore: () => vi.fn(),
        useSettingsStore: (selector: (s: never) => unknown) =>
            selector({
                general: {
                    musicBrainz: true,
                    netease: true,
                    qqMusic: true,
                },
                hotkeys: { bindings: { localSearch: { hotkey: '' } } },
                lists: {
                    album: { detail: tableConfig, table: tableConfig },
                    albumArtist: { table: tableConfig },
                    song: { table: tableConfig },
                },
                onlineSearch: { enabled: true, platforms: ['wy', 'tx', 'bili'] },
            } as never),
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
        useExternalLinks: () => ({
            externalLinks: true,
            musicBrainz: true,
            netease: true,
            qqMusic: true,
        }),
        useLastfmApiKey: () => '',
        useOnlineSearchSettings: () => ({ enabled: true, platforms: ['wy', 'tx', 'bili'] }),
        usePlayButtonBehavior: () => 'now',
        useSettingsStore: (selector: (s: never) => unknown) =>
            selector({
                general: {
                    musicBrainz: true,
                    netease: true,
                    qqMusic: true,
                },
                hotkeys: { bindings: { localSearch: { hotkey: '' } } },
                lists: {
                    album: {
                        detail: {
                            columns: [{ id: 'title_combined', width: 200 }],
                            size: 'default',
                        },
                        table: {
                            columns: [{ id: 'title_combined', width: 200 }],
                            size: 'default',
                        },
                    },
                    song: {
                        table: { columns: [{ id: 'title_combined', width: 200 }], size: 'default' },
                    },
                },
            } as never),
    };
});

vi.mock('/@/renderer/components/item-image/item-image', () => ({
    ItemImage: ({ src }: { src?: string }) => <img alt="item" src={src ?? undefined} />,
    useItemImageUrl: ({ imageUrl }: { imageUrl?: null | string }) => imageUrl ?? undefined,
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

vi.mock('/@/renderer/features/shared/components/library-header', () => ({
    LibraryHeader: ({ children, title }: { children: ReactNode; title: string }) => (
        <div>
            <h1>{title}</h1>
            {children}
        </div>
    ),
    LibraryHeaderMenu: ({ onPlay }: { onPlay: () => void }) => (
        <button onClick={() => onPlay()} type="button">
            Play Artist
        </button>
    ),
}));

vi.mock('/@/renderer/features/shared/components/library-header-bar', () => {
    const PlayButton = () => <button type="button">HeaderPlay</button>;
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

import { getDataRows, ItemCard } from '/@/renderer/components/item-card/item-card';
import { computeAlbumGroupMetadata } from '/@/renderer/components/item-list/item-table-list/album-group-metadata';
import { ExpandedAlbumListItem } from '/@/renderer/features/albums/components/expanded-album-list-item';
import AlbumListRoute from '/@/renderer/features/albums/routes/album-list-route';
import { parseOnlineArtistId } from '/@/renderer/features/artists/api/merge-streaming';
import AlbumArtistDetailFavoriteSongsListRoute from '/@/renderer/features/artists/routes/album-artist-detail-favorite-songs-list-route';
import AlbumArtistDetailRoute from '/@/renderer/features/artists/routes/album-artist-detail-route';
import AlbumArtistDetailTopSongsListRoute from '/@/renderer/features/artists/routes/album-artist-detail-top-songs-list-route';
import { clearSongGenreCache } from '/@/renderer/features/metadata-enrichment/song-genre-cache';
import { useBatchSongGenreEnrichment } from '/@/renderer/features/metadata-enrichment/use-metadata-enrichment';
import { MobilePlayerbar } from '/@/renderer/features/player/components/mobile-playerbar';
import { SharedFullscreenPlayerMetadata } from '/@/renderer/features/player/components/shared-full-screen-player-metadata';
import { streamingTrackToSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import SongListRoute from '/@/renderer/features/songs/routes/song-list-route';
import { AppRoute } from '/@/renderer/router/routes';
import { Album, AlbumArtist, LibraryItem, ServerType, Song } from '/@/shared/types/domain-types';

beforeEach(() => {
    clearSongGenreCache();
    mocks.playerSong = undefined;
    mocks.localQuery.mockResolvedValue({ updatedCount: 0 });
    mocks.getCachedGenres.mockResolvedValue({ items: [] });
    mocks.enrich.mockResolvedValue(null);
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
});

function makeOnlineArtistDetailPayload(name: string, platform: 'bili' | 'wy' = 'wy') {
    return {
        albumCount: 1,
        albums: [
            {
                artistIds: [],
                artists: [name],
                coverUrl: null,
                description: null,
                durationMs: null,
                genres: [],
                id: 'alb-1',
                name: 'Album One',
                platform,
                recordLabel: null,
                releaseDate: null,
                releaseType: 'Album',
                songCount: 5,
                webUrl: null,
                year: 2024,
            },
        ],
        artist: {
            id: '',
            imageUrl: null,
            name,
            platform,
            webUrl: null,
        },
        description: null,
        errors: [],
        genres: [],
        platformIds: {},
        relatedArtists: [],
        songCount: 1,
        topSongs: [
            {
                album: 'Album One',
                albumId: 'alb-1',
                artists: [name],
                cleanTitle: 'Song One',
                coverUrl: null,
                durationMs: 200_000,
                extra: {},
                id: 't-1',
                pageCount: null,
                platform,
                qualities: [],
                title: 'Song One',
                trackNumber: 1,
                webUrl: null,
                year: 2024,
            },
        ],
    };
}

function renderWithQuery(ui: ReactNode, initialEntries: string[] = ['/']) {
    stubBrowserGlobals();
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

function stubBrowserGlobals() {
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

describe('Online edge-case regressions', () => {
    it.each(['50%20Cent', "B'z?100%", '米津玄師 / Kenshi Yonezu'])(
        'preserves special-char artist name %s through generatePath -> AlbumArtistDetailRoute -> streaming.artistDetail',
        async (artistName) => {
            const song = streamingTrackToSong({
                album: 'Test',
                albumId: null,
                artists: [artistName],
                cleanTitle: 'Song',
                coverUrl: null,
                durationMs: 180_000,
                extra: {},
                id: '1',
                pageCount: null,
                platform: 'wy',
                qualities: [],
                title: 'Song',
                trackNumber: 1,
                webUrl: null,
                year: 2024,
            });
            expect(parseOnlineArtistId(song.artists[0].id)).toEqual({
                name: artistName,
                platform: 'wy',
            });

            mocks.artistDetail.mockResolvedValue(makeOnlineArtistDetailPayload(artistName));
            const routePath = generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
                albumArtistId: song.artists[0].id,
            });
            renderWithQuery(
                <Routes>
                    <Route
                        element={<AlbumArtistDetailRoute />}
                        path={AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL}
                    />
                </Routes>,
                [routePath],
            );

            await waitFor(() => {
                expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(artistName);
            });
            expect(mocks.artistDetail).toHaveBeenCalledWith(
                expect.objectContaining({ name: artistName }),
            );
        },
    );

    it('renders SharedFullscreenPlayerMetadata and MobilePlayerbar with empty genre/artist IDs without React duplicate-key warnings', () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        const sparseSong: Song = {
            ...streamingTrackToSong({
                album: 'No AlbumId Album',
                albumId: null,
                artists: ['Artist A', 'Artist B'],
                cleanTitle: 'Sparse',
                coverUrl: null,
                durationMs: 180_000,
                extra: {},
                genres: ['Pop', 'Rock'],
                id: 'wy-1',
                pageCount: null,
                platform: 'wy',
                qualities: [],
                title: 'Sparse',
                trackNumber: 1,
                webUrl: null,
                year: 2024,
            }),
            artists: [
                {
                    id: '',
                    imageId: null,
                    imageUrl: null,
                    name: 'Artist A',
                    userFavorite: false,
                    userRating: null,
                },
                {
                    id: '',
                    imageId: null,
                    imageUrl: null,
                    name: 'Artist B',
                    userFavorite: false,
                    userRating: null,
                },
            ],
        };
        mocks.playerSong = sparseSong;

        renderWithQuery(
            <>
                <SharedFullscreenPlayerMetadata />
                <MobilePlayerbar />
            </>,
        );

        expect(screen.getAllByText('No AlbumId Album')).toHaveLength(2);
        expect(screen.getAllByText('Artist A')).toHaveLength(2);
        expect(screen.getByText('Pop')).toBeTruthy();
        expect(screen.getByText('Rock')).toBeTruthy();

        const keyWarnings = errorSpy.mock.calls.filter((args) =>
            args.some((arg) => String(arg).includes('same key')),
        );
        errorSpy.mockRestore();
        expect(keyWarnings).toHaveLength(0);
    });

    it('hydrates initialArtist from location.state on AlbumArtistDetailRoute even when artist ID contains encoded special characters like AC/DC', async () => {
        const song = streamingTrackToSong({
            album: 'Test',
            albumId: null,
            artists: ['AC/DC'],
            cleanTitle: 'Song',
            coverUrl: null,
            durationMs: 180_000,
            extra: {},
            id: '1',
            pageCount: null,
            platform: 'wy',
            qualities: [],
            title: 'Song',
            trackNumber: 1,
            webUrl: null,
            year: 2024,
        });
        const cardArtist: AlbumArtist = {
            _itemType: LibraryItem.ALBUM_ARTIST,
            _serverId: 'online:wy',
            _serverType: ServerType.LOCAL,
            albumCount: null,
            biography: null,
            blurHash: null,
            dominantColor: null,
            duration: null,
            genres: [],
            id: song.artists[0].id,
            imageId: null,
            imageUrl: 'https://example.com/acdc.jpg',
            lastPlayedAt: null,
            mbz: null,
            missing: null,
            name: 'AC/DC',
            playCount: null,
            ratedAt: null,
            similarArtists: null,
            songCount: null,
            starredAt: null,
            thumbHash: null,
            userFavorite: false,
            userRating: null,
        };

        mocks.artistDetail.mockImplementation(() => new Promise(() => {}));

        renderWithQuery(
            <Routes>
                <Route
                    element={
                        <ItemCard
                            data={cardArtist}
                            isRound
                            itemType={LibraryItem.ALBUM_ARTIST}
                            rows={getDataRows('poster').slice(0, 1)}
                            type="poster"
                        />
                    }
                    path="/"
                />
                <Route
                    element={<AlbumArtistDetailRoute />}
                    path={AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL}
                />
            </Routes>,
        );

        fireEvent.click(screen.getByText('AC/DC'));
        await act(async () => {
            await Promise.resolve();
        });
        expect(screen.queryByRole('heading', { level: 1 })?.textContent).toBe('AC/DC');
    });

    it('preserves all genres in computeAlbumGroupMetadata when online track genres have empty id', () => {
        const song = streamingTrackToSong({
            album: 'Fantasy',
            albumId: '18905',
            artists: ['Jay Chou'],
            cleanTitle: 'Simple Love',
            coverUrl: null,
            durationMs: 270_000,
            extra: {},
            genres: ['Mandopop', 'Pop', 'R&B'],
            id: '186016',
            pageCount: null,
            platform: 'wy',
            qualities: [],
            title: 'Simple Love',
            trackNumber: 2,
            webUrl: null,
            year: 2001,
        });
        const meta = computeAlbumGroupMetadata([song], 1, ((k: string) => k) as never);
        expect(meta.genres.map((g) => g.name)).toEqual(['Mandopop', 'Pop', 'R&B']);
    });

    it('routes HashRouter special-char online artist IDs without InvalidRoute', async () => {
        stubBrowserGlobals();
        mocks.artistDetail.mockResolvedValue(makeOnlineArtistDetailPayload("B'z?100%"));
        window.location.hash = `#/library/album-artists/${encodeURIComponent("online:wy:artist:0:B'z%3F100%25")}`;

        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <MantineProvider>
                <QueryClientProvider client={client}>
                    <HashRouter>
                        <Routes>
                            <Route
                                element={<AlbumArtistDetailRoute />}
                                path={AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL}
                            />
                            <Route
                                element={<div data-testid="invalid-route">INVALID</div>}
                                path="*"
                            />
                        </Routes>
                    </HashRouter>
                </QueryClientProvider>
            </MantineProvider>,
        );

        await waitFor(() => {
            expect(screen.queryByTestId('invalid-route')).toBeNull();
            expect(screen.getByRole('heading', { level: 1 }).textContent).toBe("B'z?100%");
        });
        expect(mocks.controller.getAlbumArtistDetail).not.toHaveBeenCalled();
    });

    it('renders LIBRARY_ARTISTS_DETAIL* routes and ExpandedAlbumListItem without local RPCs on online IDs', async () => {
        mocks.artistDetail.mockResolvedValue(makeOnlineArtistDetailPayload('Jay Chou'));
        mocks.artistAlbums.mockResolvedValue({ errors: [], items: [] });
        mocks.albumDetail.mockResolvedValue({
            album: {
                artistIds: ['6452'],
                artists: ['Jay Chou'],
                coverUrl: null,
                description: null,
                durationMs: 200_000,
                genres: ['Mandopop'],
                id: '18905',
                name: 'Fantasy',
                platform: 'wy',
                recordLabel: null,
                releaseDate: null,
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
                    coverUrl: null,
                    durationMs: 200_000,
                    extra: {},
                    id: '186016',
                    pageCount: null,
                    platform: 'wy',
                    qualities: [],
                    title: 'Simple Love',
                    trackNumber: 1,
                    webUrl: null,
                    year: 2001,
                },
            ],
        });

        for (const path of [
            '/library/artists/online:wy:artist:6452',
            '/library/artists/online:wy:artist:6452/discography',
            '/library/artists/online:wy:artist:6452/songs',
            '/library/artists/online:wy:artist:6452/top-songs',
            '/library/artists/online:wy:artist:6452/favorite-songs',
        ]) {
            cleanup();
            renderWithQuery(
                <Routes>
                    <Route path={AppRoute.LIBRARY_ARTISTS_DETAIL}>
                        <Route element={<AlbumArtistDetailRoute />} index />
                        <Route
                            element={<AlbumListRoute />}
                            path={AppRoute.LIBRARY_ARTISTS_DETAIL_DISCOGRAPHY}
                        />
                        <Route
                            element={<SongListRoute />}
                            path={AppRoute.LIBRARY_ARTISTS_DETAIL_SONGS}
                        />
                        <Route
                            element={<AlbumArtistDetailTopSongsListRoute />}
                            path={AppRoute.LIBRARY_ARTISTS_DETAIL_TOP_SONGS}
                        />
                        <Route
                            element={<AlbumArtistDetailFavoriteSongsListRoute />}
                            path={AppRoute.LIBRARY_ARTISTS_DETAIL_FAVORITE_SONGS}
                        />
                    </Route>
                </Routes>,
                [path],
            );
            await waitFor(() => {
                expect(mocks.controller.getAlbumArtistDetail).not.toHaveBeenCalled();
            });
            expect(mocks.controller.getAlbumList).not.toHaveBeenCalled();
            expect(mocks.controller.getSongList).not.toHaveBeenCalled();
            expect(mocks.controller.getFavoriteSongs).not.toHaveBeenCalled();
            expect(mocks.controller.getTopSongs).not.toHaveBeenCalled();
        }

        cleanup();
        renderWithQuery(
            <ExpandedAlbumListItem
                item={
                    {
                        _itemType: LibraryItem.ALBUM,
                        _serverId: 'online:wy',
                        _serverType: ServerType.LOCAL,
                        id: 'online:wy:album:18905',
                        imageId: null,
                        name: 'Fantasy',
                    } as never
                }
            />,
        );
        await waitFor(() => {
            expect(screen.getByText('Simple Love')).toBeTruthy();
        });
        expect(mocks.controller.getAlbumDetail).not.toHaveBeenCalled();
    });

    it('restricts backfillGenresBatch to empty-genre local tracks during rapid page changes and mixed lists', async () => {
        let resolveFirstCache!: (val: { items: string[][] }) => void;
        mocks.getCachedGenres
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveFirstCache = resolve;
                    }),
            )
            .mockResolvedValue({ items: [['Electronic'], ['Pop'], ['Rock'], ['Jazz']] });

        mocks.enrich.mockResolvedValue({
            description: null,
            discNumber: null,
            fieldSources: {},
            fromCache: false,
            genres: ['Synthpop'],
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

        const makeTrack = (
            id: string,
            name: string,
            serverId: string,
            serverType: ServerType,
            genres: string[] = [],
        ): Song => ({
            ...streamingTrackToSong({
                album: 'Alb',
                albumId: null,
                artists: ['Art'],
                cleanTitle: name,
                coverUrl: null,
                durationMs: 200_000,
                extra: {},
                genres,
                id,
                pageCount: null,
                platform: 'wy',
                qualities: [],
                title: name,
                trackNumber: 1,
                webUrl: null,
                year: 2024,
            }),
            _serverId: serverId,
            _serverType: serverType,
            id,
        });

        const page1 = [makeTrack('loc-p1', 'Page1 Local', 'local-1', ServerType.LOCAL)];
        const page2 = [
            makeTrack('loc-empty', 'Empty Local', 'local-1', ServerType.LOCAL),
            makeTrack('loc-filled', 'Filled Local', 'local-1', ServerType.LOCAL, ['Classical']),
            makeTrack('srv-empty', 'Empty Subsonic', 'sub-1', ServerType.SUBSONIC),
            makeTrack('online:wy:99', 'Empty Online', 'online:wy', ServerType.LOCAL),
            makeTrack('bili:BV1xx', 'Empty Bili', 'online:bili', ServerType.LOCAL),
        ];

        function BatchProbe({ songs }: { songs: Song[] }) {
            useBatchSongGenreEnrichment(songs, true);
            return null;
        }

        const { rerender, unmount } = renderWithQuery(<BatchProbe songs={page1} />);
        rerender(
            <MantineProvider>
                <QueryClientProvider client={new QueryClient()}>
                    <MemoryRouter>
                        <BatchProbe songs={page2} />
                    </MemoryRouter>
                </QueryClientProvider>
            </MantineProvider>,
        );

        resolveFirstCache({ items: [['Ambient']] });

        await waitFor(() => {
            expect(mocks.localQuery).toHaveBeenCalled();
        });

        for (const call of mocks.localQuery.mock.calls) {
            const [, action, payload] = call;
            expect(action).toBe('backfillGenresBatch');
            for (const item of (payload as { items: Array<{ trackId: string }> }).items) {
                expect(['loc-empty', 'loc-p1']).toContain(item.trackId);
                expect(item.trackId).not.toBe('loc-filled');
                expect(item.trackId).not.toBe('srv-empty');
                expect(item.trackId).not.toBe('online:wy:99');
                expect(item.trackId).not.toBe('bili:BV1xx');
            }
        }
        expect(mocks.writeTags).not.toHaveBeenCalled();
        unmount();
    });
});
