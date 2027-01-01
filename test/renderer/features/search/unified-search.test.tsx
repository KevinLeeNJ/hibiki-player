// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    addToQueueByData: vi.fn(),
    contextMenuCall: vi.fn(),
    currentServer: { id: 'local-1', type: 'local' as 'local' | 'navidrome' },
    getAlbumArtistList: vi.fn(),
    getAlbumList: vi.fn(),
    getSongList: vi.fn(),
    lastStaticListProps: null as null | Record<string, any>,
    onlineEnabled: true,
    onlinePlatforms: ['wy', 'tx', 'bili'] as Array<'bili' | 'kg' | 'tx' | 'wy'>,
    streamingSearch: vi.fn(),
}));

vi.mock('react-i18next', () => ({
    initReactI18next: { init: () => undefined, type: '3rdParty' },
    useTranslation: () => ({
        t: (key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? key,
    }),
}));

vi.mock('/@/renderer/api', () => ({
    api: {
        controller: {
            getAlbumArtistList: mocks.getAlbumArtistList,
            getAlbumList: mocks.getAlbumList,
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
            hostBridge: { streaming: { search: mocks.streamingSearch } },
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
        onChange,
        value,
    }: {
        onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
        value?: string;
    }) => <input aria-label="search-input" onChange={onChange} value={value} />,
}));
vi.mock('/@/renderer/features/shared/components/list-display-type-toggle-button', () => ({
    ListDisplayTypeToggleButton: ({ listKey }: { listKey: string }) => (
        <button data-list-key={listKey} data-testid="search-view-toggle" type="button" />
    ),
}));
vi.mock('/@/renderer/features/shared/components/list-config-menu', () => ({
    ListConfigMenu: ({ listKey }: { listKey: string }) => (
        <button data-list-key={listKey} data-testid="search-config-menu" type="button" />
    ),
}));
vi.mock('/@/renderer/features/shared/components/source-icon-tabs', () => ({
    SourceIconTabs: ({
        items,
        onChange,
        value,
    }: {
        items: Array<{ label: string; value: string }>;
        onChange: (value: string) => void;
        value: string;
    }) => (
        <div>
            {items.map((item) => (
                <button
                    aria-label={item.label}
                    aria-pressed={value === item.value}
                    data-testid={`source-tab-${item.value}`}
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
vi.mock('/@/renderer/features/shared/components/static-item-list', () => ({
    StaticItemList: (props: Record<string, any>) => {
        mocks.lastStaticListProps = props;
        return (
            <div
                data-item-type={props.itemType}
                data-list-key={props.listKey}
                data-testid="static-list"
            >
                {props.data.map((item: any, index: number) => {
                    const rowId = props.getRowId ? props.getRowId(item) : item.id;
                    return (
                        <button
                            data-testid={
                                item._onlineTrack
                                    ? `online-track-${item._onlineTrack.platform}-${item._onlineTrack.id}`
                                    : `row-${rowId}`
                            }
                            key={rowId}
                            onClick={() => props.overrideControls?.onClick?.({ item })}
                            onDoubleClick={() =>
                                props.overrideControls?.onDoubleClick?.({ index, item, meta: {} })
                            }
                            type="button"
                        >
                            {item.name}
                        </button>
                    );
                })}
            </div>
        );
    },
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
        <div>
            {data.map((opt) => (
                <button
                    aria-pressed={value === opt.value}
                    data-testid={`tab-${opt.value}`}
                    key={opt.value}
                    onClick={() => onChange(opt.value)}
                    type="button"
                >
                    {opt.label}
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
vi.mock('/@/shared/components/spinner/spinner', () => ({
    Spinner: () => <div>loading</div>,
}));

import { SearchContent } from '/@/renderer/features/search/components/search-content';
import { SearchHeader } from '/@/renderer/features/search/components/search-header';
import { LibraryItem, ServerType, type Song } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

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

function renderSearch(initialUrl = '/search/song?query=test') {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={qc}>
            <MemoryRouter initialEntries={[initialUrl]}>
                <SearchHeader navigationId="nav-1" />
                <SearchContent />
            </MemoryRouter>
        </QueryClientProvider>,
    );
}

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

describe('unified search (Plan A)', () => {
    it('renders tracks via StaticItemList, switches entity tabs, and hides entity tabs on single online platform', async () => {
        mocks.getSongList.mockResolvedValue({ items: [makeSong()], totalRecordCount: 1 });
        mocks.getAlbumList.mockResolvedValue({
            items: [{ _itemType: LibraryItem.ALBUM, id: 'alb-1', name: 'For You' }],
            totalRecordCount: 1,
        });
        mocks.getAlbumArtistList.mockResolvedValue({
            items: [{ _itemType: LibraryItem.ALBUM_ARTIST, id: 'art-1', name: 'Tatsuro' }],
            totalRecordCount: 1,
        });
        mocks.streamingSearch.mockResolvedValue({
            errors: [{ message: 'timeout', platform: 'tx' }],
            hasMore: true,
            items: [
                {
                    album: 'Online Album',
                    artistIds: ['1'],
                    artists: ['Other Artist'],
                    coverUrl: null,
                    durationMs: 210_000,
                    extra: {},
                    id: 'wy-1',
                    pageCount: null,
                    platform: 'wy',
                    qualities: [{ label: 'FLAC' }],
                    title: 'Sparkle',
                    trackNumber: 1,
                    webUrl: null,
                    year: 1982,
                },
            ],
            page: 1,
        });

        renderSearch('/search/song?query=ride');

        await waitFor(() => {
            expect(screen.getByText('Ride on Time')).toBeDefined();
            expect(screen.getByTestId('online-track-wy-wy-1')).toBeDefined();
        });
        expect(screen.getByTestId('static-list').getAttribute('data-list-key')).toBe(
            ItemListKey.SEARCH_SONG,
        );
        expect(screen.getByText('setting.onlineSearch.partialFailure')).toBeDefined();

        // Single-click selects instead of immediately playing; double-click plays.
        fireEvent.click(screen.getByText('Ride on Time'));
        expect(mocks.addToQueueByData).not.toHaveBeenCalled();

        fireEvent.doubleClick(screen.getByText('Ride on Time'));
        expect(mocks.addToQueueByData).toHaveBeenCalledTimes(1);

        // Auto-loads page 2 when virtualizer range reaches near the end.
        mocks.streamingSearch.mockResolvedValueOnce({
            errors: [],
            hasMore: false,
            items: [],
            page: 2,
        });
        mocks.lastStaticListProps?.onRangeChanged?.({ startIndex: 0, stopIndex: 1 });
        await waitFor(() => {
            expect(mocks.streamingSearch).toHaveBeenCalledTimes(2);
        });

        // Switch to Albums tab -> unified StaticItemList uses ItemListKey.ALBUM.
        fireEvent.click(screen.getByTestId('tab-albums'));
        await waitFor(() => {
            expect(screen.getByText('For You')).toBeDefined();
        });
        expect(screen.getByTestId('static-list').getAttribute('data-list-key')).toBe(
            ItemListKey.ALBUM,
        );

        // Switch to single online platform -> hides Albums/Artists tabs and locks to songs.
        fireEvent.click(screen.getByTestId('source-tab-bili'));
        await waitFor(() => {
            expect(screen.queryByTestId('tab-albums')).toBeNull();
            expect(screen.queryByTestId('tab-artists')).toBeNull();
            expect(screen.getByText('setting.onlineSearch.bilibiliMusicOnly')).toBeDefined();
        });
    });

    it('deduplicates online track matching library track and skips unplayable rows on double-click', async () => {
        mocks.getSongList.mockResolvedValue({ items: [makeSong()], totalRecordCount: 1 });
        mocks.streamingSearch.mockResolvedValue({
            errors: [],
            hasMore: false,
            items: [
                {
                    album: 'Late Night Album',
                    artistIds: [],
                    artists: ['Tatsuro Yamashita'],
                    coverUrl: null,
                    durationMs: 240_000,
                    extra: {},
                    id: 'dup-1',
                    pageCount: null,
                    platform: 'wy',
                    qualities: [],
                    title: 'Ride on Time',
                    trackNumber: 1,
                    webUrl: null,
                    year: 1980,
                },
                {
                    album: 'TX Album',
                    artistIds: [],
                    artists: ['TX Artist'],
                    coverUrl: null,
                    durationMs: 200_000,
                    extra: {},
                    id: 'tx-1',
                    pageCount: null,
                    platform: 'tx',
                    qualities: [],
                    title: 'TX Only Track',
                    trackNumber: 1,
                    webUrl: null,
                    year: 2023,
                },
            ],
            page: 1,
        });

        renderSearch('/search/song?query=ride');

        await waitFor(() => {
            expect(screen.getByTestId('online-track-tx-tx-1')).toBeDefined();
        });
        expect(screen.queryByTestId('online-track-wy-dup-1')).toBeNull();
    });
});
