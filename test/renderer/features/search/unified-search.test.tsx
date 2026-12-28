import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
// @vitest-environment jsdom
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    addToQueueByData: vi.fn(),
    contextMenuCall: vi.fn(),
    currentServer: { id: 'local-1', type: 'local' as 'local' | 'navidrome' },
    getAlbumArtistList: vi.fn(),
    getAlbumList: vi.fn(),
    getSongDetail: vi.fn(),
    getSongList: vi.fn(),
    onlineEnabled: true,
    onlinePlatforms: ['wy', 'tx', 'bili'] as Array<'bili' | 'kg' | 'kw' | 'mg' | 'tx' | 'wy'>,
    streamingSearch: vi.fn(),
    userSourceStatus: vi.fn(),
}));

vi.mock('react-i18next', () => ({
    initReactI18next: {
        init: () => undefined,
        type: '3rdParty',
    },
    useTranslation: () => ({
        t: (key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? key,
    }),
}));

vi.mock('/@/renderer/api', () => ({
    api: {
        controller: {
            getAlbumArtistList: mocks.getAlbumArtistList,
            getAlbumList: mocks.getAlbumList,
            getSongDetail: mocks.getSongDetail,
            getSongList: mocks.getSongList,
        },
    },
}));

vi.mock('/@/renderer/features/player/context/player-context', () => ({
    usePlayer: () => ({ addToQueueByData: mocks.addToQueueByData }),
}));

vi.mock('/@/renderer/features/context-menu/context-menu-controller', () => ({
    ContextMenuController: { call: mocks.contextMenuCall },
}));

vi.mock('/@/renderer/store', () => ({
    useCurrentServer: () => mocks.currentServer,
    useOnlineSearchSettings: () => ({
        enabled: mocks.onlineEnabled,
        platforms: mocks.onlinePlatforms,
    }),
    usePlayButtonBehavior: () => 'now',
}));

vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        getDesktopBridge: () => ({
            hostBridge: {
                streaming: {
                    search: mocks.streamingSearch,
                    userSources: { status: mocks.userSourceStatus },
                },
            },
            runtimeInfo: { host: 'tauri', isWindows: false },
        }),
        isDesktop: () => true,
    };
});

vi.mock('/@/renderer/components/page-header/page-header', () => ({
    PageHeader: ({ children }: { children: React.ReactNode }) => <header>{children}</header>,
}));
vi.mock('/@/renderer/features/shared/components/filter-bar', () => ({
    FilterBar: ({ children }: { children: React.ReactNode }) => (
        <div data-testid="search-filter-bar">{children}</div>
    ),
}));
vi.mock('/@/renderer/features/shared/components/library-header-bar', () => {
    const LibraryHeaderBar = ({ children }: { children: React.ReactNode }) => <div>{children}</div>;
    LibraryHeaderBar.Title = ({ children }: { children: React.ReactNode }) => <h1>{children}</h1>;
    return { LibraryHeaderBar };
});
vi.mock('/@/renderer/features/shared/components/search-input', () => ({
    SearchInput: ({
        defaultValue,
        onChange,
        value,
    }: {
        defaultValue?: string;
        onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
        value?: string;
    }) => (
        <input
            aria-label="search-input"
            defaultValue={value === undefined ? defaultValue : undefined}
            onChange={onChange}
            value={value}
        />
    ),
}));
vi.mock('/@/renderer/features/shared/components/animated-page', () => ({
    AnimatedPage: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('/@/renderer/components/item-image/item-image', () => ({
    ItemImage: ({ alt }: { alt?: string }) => <img alt={alt || 'cover'} />,
}));
vi.mock('/@/shared/components/segmented-control/segmented-control', () => ({
    SegmentedControl: ({
        data,
        onChange,
        value,
    }: {
        data: Array<{ label: string; value: string }>;
        onChange: (value: string) => void;
        value: string;
    }) => (
        <div data-testid="segmented-control" data-value={value}>
            {data.map((item) => (
                <button
                    aria-pressed={item.value === value}
                    data-source-option={item.value}
                    key={item.value}
                    onClick={() => onChange(item.value)}
                    type="button"
                >
                    {item.label}
                </button>
            ))}
        </div>
    ),
}));
vi.mock('/@/shared/components/stack/stack', () => ({
    Stack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('/@/shared/components/switch/switch', () => ({
    Switch: ({ checked, label }: { checked?: boolean; label?: string }) => (
        <label>
            <input checked={checked} readOnly type="checkbox" />
            {label}
        </label>
    ),
}));
vi.mock('/@/shared/components/button/button', () => ({
    Button: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => (
        <button onClick={onClick} type="button">
            {children}
        </button>
    ),
}));
vi.mock('/@/shared/components/group/group', () => ({
    Group: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('/@/shared/components/action-icon/action-icon', () => ({
    ActionIcon: ({
        'aria-label': ariaLabel,
        href,
        icon,
        onClick,
    }: {
        'aria-label'?: string;
        href?: string;
        icon?: string;
        onClick?: (e: React.MouseEvent<HTMLElement>) => void;
    }) =>
        href ? (
            <a href={href}>open</a>
        ) : (
            <button aria-label={ariaLabel || icon} onClick={onClick} type="button">
                {icon}
            </button>
        ),
}));
vi.mock('/@/shared/components/icon/icon', () => ({
    Icon: ({ icon }: { icon: string }) => <span data-icon={icon} />,
}));
vi.mock('/@/shared/components/spinner/spinner', () => ({
    Spinner: () => <div>loading</div>,
}));

import { SearchContent } from '/@/renderer/features/search/components/search-content';
import { SearchHeader } from '/@/renderer/features/search/components/search-header';
import { LibraryItem, ServerType, type Song } from '/@/shared/types/domain-types';

function makeSong(overrides: Partial<Song> = {}): Song {
    return {
        _itemType: LibraryItem.SONG,
        _serverId: 'local-1',
        _serverType: ServerType.LOCAL,
        album: 'Late Night Album',
        albumArtistName: 'Tatsuro Yamashita',
        albumArtists: [],
        albumId: 'alb-1',
        artistName: 'Tatsuro Yamashita',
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
        createdAt: '2024-01-01T00:00:00.000Z',
        date: null,
        discNumber: 1,
        discSubtitle: null,
        duration: 240000,
        explicitStatus: null,
        folderId: null,
        gain: null,
        genres: [],
        id: 'song-1',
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
        name: 'Ride on Time',
        originalDate: null,
        originalYear: null,
        participants: null,
        path: '/music/ride-on-time.flac',
        peak: null,
        playCount: 0,
        releaseDate: null,
        releaseYear: 1980,
        sampleRate: 44100,
        size: 1000,
        sortName: 'Ride on Time',
        tags: null,
        thumbHash: null,
        trackNumber: 1,
        trackSubtitle: null,
        updatedAt: '2024-01-01T00:00:00.000Z',
        userFavorite: false,
        userRating: null,
        year: 1980,
        ...overrides,
    };
}

function renderWithProviders(ui: React.ReactNode, initialUrl = '/search/song') {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={qc}>
            <MemoryRouter initialEntries={[initialUrl]}>{ui}</MemoryRouter>
        </QueryClientProvider>,
    );
}

describe('SearchHeader unified sources', () => {
    afterEach(() => {
        cleanup();
        mocks.onlineEnabled = true;
        mocks.onlinePlatforms = ['wy', 'tx', 'bili'];
    });

    it('renders unified sources (all, library, enabled online platforms) with no library/online scope toggle', () => {
        renderWithProviders(<SearchHeader navigationId="nav-1" />, '/search/song?query=test');

        const controls = screen.getAllByTestId('segmented-control');
        expect(controls).toHaveLength(1);
        expect(screen.queryByText('setting.onlineSearch.online')).toBeNull();

        const options = Array.from(controls[0].querySelectorAll('button')).map((btn) =>
            btn.getAttribute('data-source-option'),
        );
        expect(options).toEqual(['all', 'library', 'wy', 'tx', 'bili']);
        expect(screen.getByText('All')).toBeTruthy();
        expect(screen.getByText('Library')).toBeTruthy();
        expect(screen.queryByText('setting.onlineSearch.bilibiliMusicOnly')).toBeNull();
    });

    it('shows Bilibili music-only toggle only when source is bili', () => {
        renderWithProviders(
            <SearchHeader navigationId="nav-bili" />,
            '/search/song?query=test&source=bili',
        );
        expect(screen.getByText('setting.onlineSearch.bilibiliMusicOnly')).toBeTruthy();
    });

    it('omits source filter bar clutter when online search is disabled', () => {
        mocks.onlineEnabled = false;
        renderWithProviders(<SearchHeader navigationId="nav-2" />, '/search/song?query=test');

        expect(screen.queryByTestId('search-filter-bar')).toBeNull();
        expect(screen.queryByTestId('segmented-control')).toBeNull();
    });

    it('hides Bilibili music-only toggle when source is library or a non-bili platform', () => {
        renderWithProviders(
            <SearchHeader navigationId="nav-3" />,
            '/search/song?query=test&source=library',
        );
        expect(screen.queryByText('setting.onlineSearch.bilibiliMusicOnly')).toBeNull();
    });
});

describe('SearchContent unified results', () => {
    afterEach(() => {
        cleanup();
        mocks.addToQueueByData.mockReset();
        mocks.contextMenuCall.mockReset();
        mocks.getSongList.mockReset();
        mocks.getAlbumList.mockReset();
        mocks.getAlbumArtistList.mockReset();
        mocks.streamingSearch.mockReset();
        mocks.userSourceStatus.mockReset();
        mocks.onlineEnabled = true;
        mocks.onlinePlatforms = ['wy', 'tx', 'bili'];
    });

    it('merges library and online results, dedupes duplicates, and aligns compact durations and actions', async () => {
        mocks.getSongList.mockResolvedValue({ items: [makeSong()], totalRecordCount: 1 });
        mocks.getAlbumList.mockResolvedValue({
            items: [
                {
                    _itemType: LibraryItem.ALBUM,
                    _serverId: 'local-1',
                    _serverType: ServerType.LOCAL,
                    albumArtistName: 'Tatsuro Yamashita',
                    albumArtists: [],
                    id: 'alb-1',
                    imageId: null,
                    imageUrl: null,
                    name: 'For You',
                },
            ],
            totalRecordCount: 1,
        });
        mocks.getAlbumArtistList.mockResolvedValue({
            items: [
                {
                    _itemType: LibraryItem.ALBUM_ARTIST,
                    _serverId: 'local-1',
                    _serverType: ServerType.LOCAL,
                    albumCount: 3,
                    id: 'art-1',
                    imageId: null,
                    imageUrl: null,
                    name: 'Tatsuro Yamashita',
                },
            ],
            totalRecordCount: 1,
        });
        mocks.userSourceStatus.mockResolvedValue({ initialized: true, sources: { wy: ['320k'] } });
        mocks.streamingSearch.mockResolvedValue({
            errors: [],
            hasMore: false,
            items: [
                {
                    album: 'Online Album',
                    albumId: 'oa-1',
                    artists: ['Tatsuro Yamashita'],
                    cleanTitle: 'Ride on Time',
                    coverUrl: null,
                    durationMs: 240000,
                    extra: {},
                    id: 'dup-1',
                    pageCount: null,
                    platform: 'wy',
                    qualities: [{ bitrateKbps: 320, format: 'mp3', label: '320K' }],
                    title: 'Ride on Time',
                    trackNumber: 1,
                    webUrl: 'https://music.163.com/#/song?id=dup-1',
                    year: 1980,
                },
                {
                    album: 'Midnight City',
                    albumId: 'oa-2',
                    artists: ['Anri'],
                    cleanTitle: 'Remember Summer Days',
                    coverUrl: null,
                    durationMs: 250000,
                    extra: {},
                    id: 'wy-2',
                    pageCount: null,
                    platform: 'wy',
                    qualities: [{ bitrateKbps: null, format: 'flac', label: 'FLAC' }],
                    title: 'Remember Summer Days',
                    trackNumber: 2,
                    webUrl: 'https://music.163.com/#/song?id=wy-2',
                    year: 1983,
                },
            ],
            page: 1,
        });

        renderWithProviders(<SearchContent />, '/search/song?query=Ride');

        await waitFor(() => {
            expect(screen.getByTestId('search-section-tracks')).toBeTruthy();
        });

        // Unified tracks, albums, and artists all render together; duplicate online track is deduped in favor of library
        expect(screen.getByTestId('library-track-song-1')).toBeTruthy();
        expect(screen.queryByTestId('online-track-wy-dup-1')).toBeNull();
        expect(screen.getByTestId('online-track-wy-wy-2')).toBeTruthy();
        expect(screen.getByTestId('search-section-albums')).toBeTruthy();
        expect(screen.getByText('For You')).toBeTruthy();
        expect(screen.getByTestId('search-section-artists')).toBeTruthy();

        // Compact mm:ss duration formatting and aligned 3-slot actions across library and online rows
        expect(screen.getByText('4:00')).toBeTruthy();
        expect(screen.getByText('4:10')).toBeTruthy();
        const libActions = screen.getByTestId('library-track-song-1').lastElementChild;
        const onlineActions = screen.getByTestId('online-track-wy-wy-2').lastElementChild;
        expect(libActions?.children).toHaveLength(3);
        expect(onlineActions?.children).toHaveLength(3);

        fireEvent.click(screen.getByTestId('library-track-song-1'));
        expect(mocks.addToQueueByData).toHaveBeenCalledWith(
            [expect.objectContaining({ id: 'song-1' })],
            'now',
        );
    });

    it('renders em-dash for zero-duration online tracks and long mm:ss without wrapping units', async () => {
        mocks.getSongList.mockResolvedValue({
            items: [makeSong({ duration: 636_000, id: 'long-1', name: 'Long Song' })],
            totalRecordCount: 1,
        });
        mocks.getAlbumList.mockResolvedValue({ items: [], totalRecordCount: 0 });
        mocks.getAlbumArtistList.mockResolvedValue({ items: [], totalRecordCount: 0 });
        mocks.userSourceStatus.mockResolvedValue({ initialized: true, sources: { mg: ['320k'] } });
        mocks.streamingSearch.mockResolvedValue({
            errors: [],
            hasMore: false,
            items: [
                {
                    album: 'Migu Album',
                    albumId: 'mg-alb-1',
                    artists: ['Artist'],
                    cleanTitle: 'Zero Duration Track',
                    coverUrl: null,
                    durationMs: 0,
                    extra: {},
                    id: 'mg-1',
                    pageCount: null,
                    platform: 'mg',
                    qualities: [{ bitrateKbps: 320, format: 'mp3', label: '320K' }],
                    title: 'Zero Duration Track',
                    trackNumber: 1,
                    webUrl: 'https://music.migu.cn/v3/music/song/mg-1',
                    year: 2024,
                },
            ],
            page: 1,
        });

        renderWithProviders(<SearchContent />, '/search/song?query=test');

        await waitFor(() => {
            expect(screen.getByTestId('library-track-long-1')).toBeTruthy();
        });
        expect(screen.getByText('10:36')).toBeTruthy();
        expect(screen.getByTestId('online-track-mg-mg-1').textContent).toContain('—');
    });

    it('expands tracks and displays page 2 results when clicking load more on the All tab', async () => {
        const titles = [
            'Alpha',
            'Bravo',
            'Charlie',
            'Delta',
            'Echo',
            'Foxtrot',
            'Golf',
            'Hotel',
            'India',
            'Juliet',
            'Kilo',
            'Lima',
        ];
        const librarySongs = titles.map((title, idx) =>
            makeSong({ duration: 180_000 + idx * 10_000, id: `lib-${idx + 1}`, name: title }),
        );
        mocks.getSongList.mockResolvedValue({
            items: librarySongs,
            totalRecordCount: librarySongs.length,
        });
        mocks.getAlbumList.mockResolvedValue({ items: [], totalRecordCount: 0 });
        mocks.getAlbumArtistList.mockResolvedValue({ items: [], totalRecordCount: 0 });
        mocks.userSourceStatus.mockResolvedValue({ initialized: true, sources: { wy: ['320k'] } });
        mocks.streamingSearch.mockImplementation(async ({ page }: { page: number }) => ({
            errors: [],
            hasMore: page === 1,
            items: [
                {
                    album: `Online Album P${page}`,
                    albumId: `wy-alb-${page}`,
                    artists: ['Artist'],
                    cleanTitle: `Online Track Page ${page}`,
                    coverUrl: null,
                    durationMs: 210_000,
                    extra: {},
                    id: `wy-p${page}`,
                    pageCount: null,
                    platform: 'wy',
                    qualities: [{ bitrateKbps: 320, format: 'mp3', label: '320K' }],
                    title: `Online Track Page ${page}`,
                    trackNumber: 1,
                    webUrl: `https://music.163.com/#/song?id=${page}`,
                    year: 2024,
                },
            ],
            page,
        }));

        renderWithProviders(<SearchContent />, '/search/song?query=test');

        await waitFor(() => {
            expect(screen.getByTestId('library-track-lib-1')).toBeTruthy();
        });
        // Collapsed preview caps visible rows at INITIAL_TRACK_PREVIEW (10)
        expect(screen.queryByTestId('library-track-lib-12')).toBeNull();

        fireEvent.click(screen.getByText('setting.onlineSearch.loadMore'));

        await waitFor(() => {
            expect(screen.getByTestId('library-track-lib-12')).toBeTruthy();
            expect(screen.getByTestId('online-track-wy-wy-p1')).toBeTruthy();
            expect(screen.getByTestId('online-track-wy-wy-p2')).toBeTruthy();
        });
    });
});
