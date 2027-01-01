// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    accountPlaylists: vi.fn(),
    addToQueueByData: vi.fn(),
    lastStaticListProps: null as null | Record<string, any>,
    onPlayRef: vi.fn(),
    playlistTracks: vi.fn(),
    setItemCount: vi.fn(),
}));

vi.mock('react-i18next', () => ({
    initReactI18next: { init: () => undefined, type: '3rdParty' },
    useTranslation: () => ({
        t: (key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? key,
    }),
}));

vi.mock('/@/renderer/context/list-context', () => ({
    useListContext: () => ({ setItemCount: mocks.setItemCount }),
}));

vi.mock('/@/renderer/features/player/context/player-context', () => ({
    usePlayer: () => ({ addToQueueByData: mocks.addToQueueByData }),
}));

vi.mock('/@/renderer/features/settings/components/general/streaming-accounts-settings', () => ({
    useStreamingAuthStatuses: () => ({ data: { wy: { loggedIn: true } } }),
}));

vi.mock('/@/renderer/store', () => ({
    useCurrentServerId: () => 'local-1',
    useListSettings: () => ({ display: 'table' }),
    useSettingsStore: (selector: (s: any) => any) => selector({ lists: {} }),
    useSettingsStoreActions: () => ({ setList: vi.fn() }),
}));

vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        getDesktopBridge: () => ({
            hostBridge: {
                streaming: {
                    accountPlaylists: mocks.accountPlaylists,
                    playlistTracks: mocks.playlistTracks,
                },
            },
            runtimeInfo: { host: 'tauri', isWindows: false },
        }),
        isDesktop: () => true,
    };
});

vi.mock('/@/renderer/features/shared/components/filter-bar', () => ({
    FilterBar: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('/@/renderer/features/shared/components/list-display-type-toggle-button', () => ({
    ListDisplayTypeToggleButton: () => <button data-testid="toggle-view" type="button" />,
}));

vi.mock('/@/renderer/features/shared/components/list-config-menu', () => ({
    ListConfigMenu: () => <button data-testid="config-menu" type="button" />,
}));

vi.mock('/@/renderer/features/shared/components/search-input', () => ({
    SearchInput: ({ onChange, value }: { onChange: any; value: string }) => (
        <input aria-label="filter-input" onChange={onChange} value={value} />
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
                {props.data.map((item: any, index: number) => (
                    <button
                        data-testid={`row-${item.id}`}
                        key={item.id}
                        onClick={() => props.overrideControls?.onClick?.({ item })}
                        onDoubleClick={() =>
                            props.overrideControls?.onDoubleClick?.({ index, item, meta: {} })
                        }
                        type="button"
                    >
                        {item.name}
                    </button>
                ))}
            </div>
        );
    },
}));

import { OnlineFavoritesContent } from '/@/renderer/features/favorites/components/online-favorites-content';
import { LibraryItem } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

function renderContent() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <MantineProvider>
            <QueryClientProvider client={client}>
                <OnlineFavoritesContent onPlayRef={mocks.onPlayRef} platform="wy" />
            </QueryClientProvider>
        </MantineProvider>,
    );
}

beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        value: vi.fn().mockImplementation((query: string) => ({
            addEventListener: vi.fn(),
            addListener: vi.fn(),
            dispatchEvent: vi.fn(),
            matches: false,
            media: query,
            onchange: null,
            removeEventListener: vi.fn(),
            removeListener: vi.fn(),
        })),
        writable: true,
    });
    mocks.accountPlaylists.mockResolvedValue([
        {
            coverUrl: null,
            creator: 'Tester',
            id: 'pl-liked',
            isLiked: true,
            name: 'Liked Songs',
            platform: 'wy',
            trackCount: 2,
        },
        {
            coverUrl: null,
            creator: 'Tester',
            id: 'pl-regular',
            isLiked: false,
            name: 'Regular Playlist',
            platform: 'wy',
            trackCount: 5,
        },
    ]);
    mocks.playlistTracks.mockResolvedValue({
        playlist: { id: 'pl-liked' },
        tracks: [
            {
                album: 'Album A',
                artistIds: ['a1'],
                artists: ['Artist A'],
                coverUrl: null,
                durationMs: 200_000,
                extra: {},
                id: 't1',
                pageCount: null,
                platform: 'wy',
                qualities: [],
                title: 'Track One',
                trackNumber: 1,
                webUrl: null,
                year: 2024,
            },
            {
                album: 'Album B',
                artistIds: ['a2'],
                artists: ['Artist B'],
                coverUrl: null,
                durationMs: 180_000,
                extra: {},
                id: 't2',
                pageCount: null,
                platform: 'wy',
                qualities: [],
                title: 'Track Two',
                trackNumber: 2,
                webUrl: null,
                year: 2024,
            },
        ],
    });
});

afterEach(cleanup);

describe('OnlineFavoritesContent (direct liked playlist view)', () => {
    it('renders liked playlist tracks directly, skips regular playlists, and registers header play action', async () => {
        renderContent();

        await waitFor(() => {
            expect(screen.getByText('Track One')).toBeDefined();
        });
        expect(screen.queryByText('Regular Playlist')).toBeNull();
        expect(screen.getByTestId('static-list').getAttribute('data-list-key')).toBe(
            ItemListKey.PLAYLIST_SONG,
        );
        expect(screen.getByTestId('static-list').getAttribute('data-item-type')).toBe(
            LibraryItem.SONG,
        );
        expect(mocks.setItemCount).toHaveBeenLastCalledWith(2);

        const lastPlayFn = mocks.onPlayRef.mock.calls.at(-1)?.[0];
        expect(typeof lastPlayFn).toBe('function');
        lastPlayFn();
        expect(mocks.addToQueueByData).toHaveBeenCalledTimes(1);

        fireEvent.doubleClick(screen.getByText('Track One'));
        expect(mocks.addToQueueByData).toHaveBeenCalledTimes(2);
    });

    it('shows empty state when no liked playlist exists for the account', async () => {
        mocks.accountPlaylists.mockResolvedValue([
            {
                coverUrl: null,
                creator: 'Tester',
                id: 'pl-regular',
                isLiked: false,
                name: 'Regular Playlist',
                platform: 'wy',
                trackCount: 5,
            },
        ]);
        renderContent();

        await waitFor(() => {
            expect(screen.getByText('page.favorites.onlineLikedMissing')).toBeDefined();
        });
        expect(mocks.setItemCount).toHaveBeenLastCalledWith(0);
    });
});
