// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { React?: typeof React }).React = React;

import { InlineSidebarSearch } from '/@/renderer/features/sidebar/components/inline-sidebar-search';

vi.mock('react-i18next', () => ({
    initReactI18next: { init: () => undefined, type: '3rdParty' },
    useTranslation: () => ({
        t: (key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? key,
    }),
}));

vi.mock('react-router', () => ({
    generatePath: (route: string) => route,
    useLocation: () => ({ pathname: '/' }),
    useNavigate: () => mocks.navigate,
    useSearchParams: () => [new URLSearchParams(), vi.fn()],
}));

const mocks = vi.hoisted(() => ({
    addToQueueByData: vi.fn(),
    navigate: vi.fn(),
    onlineSearch: vi.fn(),
    privateMode: false,
    serverId: 'server-1',
    useQuery: vi.fn(),
}));

vi.mock('@tanstack/react-query', () => ({
    useQuery: (args: unknown) => mocks.useQuery(args),
    useQueryClient: () => ({ getQueriesData: () => [], getQueryData: () => undefined }),
}));

vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        hostBridge: {
            streaming: {
                search: mocks.onlineSearch,
            },
        },
        runtimeInfo: { host: 'tauri', isWindows: true },
    }),
    isDesktop: () => true,
}));

vi.mock('/@/renderer/api', () => ({
    api: {
        controller: {
            getSongDetail: vi.fn(),
        },
    },
}));

vi.mock('/@/renderer/features/metadata-enrichment/use-metadata-enrichment', () => ({
    useEnrichedArtistAvatar: () => ({
        avatarUrl: undefined,
        data: null,
        isLoading: false,
    }),
}));

vi.mock('/@/shared/components/image/image', () => ({
    BaseImage: ({ src }: { src?: string }) => <img alt="" src={src} />,
}));

vi.mock('/@/renderer/features/player/context/player-context', () => ({
    usePlayer: () => ({ addToQueueByData: mocks.addToQueueByData }),
}));

vi.mock('/@/renderer/store', () => ({
    useAppStore: (selector: (state: { privateMode: boolean }) => boolean) => selector(mocks),
    useCommandPalette: () => ({ open: vi.fn() }),
    useCurrentServer: () => ({ id: 'server-1', type: 'navidrome' }),
    useCurrentServerId: () => mocks.serverId,
    useOnlineSearchSettings: () => ({
        enabled: true,
        platforms: ['wy', 'tx', 'kg', 'bili'],
    }),
}));

vi.mock('/@/renderer/components/item-image/item-image', () => ({
    ItemImage: () => null,
}));

vi.mock('/@/renderer/features/search/api/search-api', () => ({
    searchQueries: {
        search: (args: unknown) => ({ queryFn: vi.fn(), queryKey: ['search', args] }),
    },
}));

describe('InlineSidebarSearch', () => {
    let originalResizeObserver: typeof ResizeObserver | undefined;

    beforeEach(() => {
        mocks.useQuery.mockReturnValue({ data: undefined, isFetching: false });
        mocks.onlineSearch.mockReset();
        mocks.navigate.mockReset();
        mocks.privateMode = false;
        mocks.serverId = 'server-1';
        localStorage.clear();
        originalResizeObserver = globalThis.ResizeObserver;
        globalThis.ResizeObserver = class {
            disconnect = vi.fn();
            observe = vi.fn();
            unobserve = vi.fn();
        } as unknown as typeof ResizeObserver;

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

        vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
            () =>
                ({
                    bottom: 52,
                    height: 36,
                    left: 16,
                    right: 216,
                    toJSON: () => ({}),
                    top: 16,
                    width: 200,
                    x: 16,
                    y: 16,
                }) as DOMRect,
        );
    });

    afterEach(() => {
        cleanup();
        if (originalResizeObserver) {
            globalThis.ResizeObserver = originalResizeObserver;
        }
        vi.restoreAllMocks();
    });

    it('renders the dropdown in a top-level portal outside clipping containers and stays open on scope clicks', () => {
        render(
            <MantineProvider>
                <div data-testid="clipping-sidebar" style={{ overflow: 'hidden' }}>
                    <InlineSidebarSearch />
                </div>
            </MantineProvider>,
        );

        const sidebar = screen.getByTestId('clipping-sidebar');
        const input = sidebar.querySelector('[data-search-input="true"]') as HTMLInputElement;
        expect(input).not.toBeNull();

        fireEvent.focus(input);

        const commandPaletteButton = screen.getByText('Command Palette');
        expect(sidebar.contains(commandPaletteButton)).toBe(false);

        const dropdownEl = commandPaletteButton.closest('[style*="top: 58px"]') as HTMLElement;
        expect(dropdownEl).not.toBeNull();
        expect(dropdownEl.style.left).toBe('16px');
        expect(dropdownEl.style.width).toBe('280px');

        const tracksScopeButton = screen.getByText('entity.track');
        fireEvent.mouseDown(tracksScopeButton);
        fireEvent.click(tracksScopeButton);

        expect(screen.queryByText('Command Palette')).not.toBeNull();

        fireEvent.mouseDown(document.body);
        expect(screen.queryByText('common.all')).toBeNull();
    });

    it('keeps the latest five submitted terms and reopens, removes and clears them', () => {
        const view = () => (
            <MantineProvider>
                <InlineSidebarSearch />
            </MantineProvider>
        );
        const { unmount } = render(view());
        const input = screen.getByRole('textbox');
        for (const value of ['old', 'A & B', 'three', 'four', 'five', 'six', ' THREE ']) {
            fireEvent.change(input, { target: { value } });
            fireEvent.keyDown(input, { key: 'Enter' });
        }
        unmount();
        render(view());
        fireEvent.focus(screen.getByRole('textbox'));
        expect(screen.queryByText('old')).toBeNull();
        expect(screen.queryByText('three')).toBeNull();
        expect(
            screen.getByText('THREE').compareDocumentPosition(screen.getByText('six')) &
                Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
        fireEvent.click(screen.getByText('A & B'));
        expect(mocks.navigate).toHaveBeenLastCalledWith(
            expect.stringContaining('?query=A%20%26%20B'),
        );
        fireEvent.click(screen.getByLabelText('Clear search'));
        fireEvent.click(screen.getAllByLabelText('search.removeRecent')[0]);
        expect(screen.queryByText('A & B')).toBeNull();
        fireEvent.click(screen.getByText('search.clearRecent'));
        expect(screen.queryByText('search.recent')).toBeNull();
    });

    it('isolates libraries and skips private, unfinished and IME searches', () => {
        const view = () => (
            <MantineProvider>
                <InlineSidebarSearch />
            </MantineProvider>
        );
        const { rerender } = render(view());
        const input = screen.getByRole('textbox');
        fireEvent.change(input, { target: { value: '拼音' } });
        fireEvent.keyDown(input, { isComposing: true, key: 'Enter' });
        expect(mocks.navigate).not.toHaveBeenCalled();
        fireEvent.change(input, { target: { value: 'saved' } });
        fireEvent.keyDown(input, { key: 'Enter' });
        mocks.privateMode = true;
        rerender(view());
        fireEvent.change(input, { target: { value: '' } });
        expect(screen.queryByText('search.recent')).toBeNull();
        fireEvent.change(input, { target: { value: 'private' } });
        fireEvent.keyDown(input, { key: 'Enter' });
        mocks.privateMode = false;
        mocks.serverId = 'server-2';
        rerender(view());
        fireEvent.focus(screen.getByRole('textbox'));
        expect(screen.queryByText('search.recent')).toBeNull();
        mocks.serverId = 'server-1';
        rerender(view());
        fireEvent.focus(screen.getByRole('textbox'));
        expect(screen.getByText('saved')).toBeTruthy();
        expect(screen.queryByText('private')).toBeNull();
        expect(screen.queryByText('拼音')).toBeNull();
    });

    it('renders online platform results separated by a horizontal divider', async () => {
        mocks.useQuery.mockImplementation((args: { queryKey?: unknown[] }) => {
            if (args.queryKey?.[0] === 'streaming') {
                return {
                    data: {
                        errors: [],
                        hasMore: false,
                        items: [
                            {
                                album: '叶惠美',
                                albumId: '18905',
                                artists: ['周杰伦'],
                                cleanTitle: '晴天',
                                coverUrl: 'https://p1.music.126.net/a.jpg',
                                durationMs: 269000,
                                extra: {},
                                id: '186016',
                                pageCount: null,
                                platform: 'wy',
                                qualities: [],
                                title: '晴天',
                                trackNumber: 3,
                                webUrl: 'https://music.163.com/#/song?id=186016',
                                year: 2003,
                            },
                        ],
                        page: 1,
                    },
                    isFetching: false,
                };
            }
            return { data: undefined, isFetching: false };
        });

        render(
            <MantineProvider>
                <div data-testid="clipping-sidebar" style={{ overflow: 'hidden' }}>
                    <InlineSidebarSearch />
                </div>
            </MantineProvider>,
        );

        const input = screen
            .getByTestId('clipping-sidebar')
            .querySelector('[data-search-input="true"]') as HTMLInputElement;
        fireEvent.focus(input);
        fireEvent.change(input, { target: { value: '晴天' } });

        await screen.findByText('晴天');
        expect(screen.getByRole('separator')).not.toBeNull();
        expect(screen.getByText('Online')).not.toBeNull();
        expect(screen.getByText('setting.onlineSearch.platforms.wy')).not.toBeNull();
        fireEvent.click(screen.getByText('晴天'));
        expect(JSON.parse(localStorage.getItem('hibiki:recent-searches:server-1')!)).toEqual([
            '晴天',
        ]);
        expect(mocks.addToQueueByData.mock.calls[0][0][0]).toMatchObject({
            _serverId: 'online:wy',
            id: 'online:wy:186016',
        });
    });

    it('enforces >= 12px search tags, concentric footer radius, DPI-safe dividers, and focus-visible in sidebar CSS', () => {
        const sidebarDir = resolve(process.cwd(), 'frontend/renderer/features/sidebar/components');
        const actionBarCss = readFileSync(resolve(sidebarDir, 'action-bar.module.css'), 'utf8');
        const collapsedItemCss = readFileSync(
            resolve(sidebarDir, 'collapsed-sidebar-item.module.css'),
            'utf8',
        );
        const playlistListCss = readFileSync(
            resolve(sidebarDir, 'sidebar-playlist-list.module.css'),
            'utf8',
        );
        const collectionListCss = readFileSync(
            resolve(sidebarDir, 'sidebar-collection-list.module.css'),
            'utf8',
        );

        expect(actionBarCss).not.toContain('0.68rem');
        expect(actionBarCss).not.toContain('0.72rem');
        expect(actionBarCss).toContain('border-radius: 0 0 11px 11px;');

        expect(collapsedItemCss).not.toContain('outline: none');
        expect(collapsedItemCss).toContain('outline: 2px solid var(--ink');

        expect(playlistListCss).toContain('width: 0;');
        expect(playlistListCss).toContain('border-left: 1px solid');

        expect(collectionListCss).not.toContain('lighten(');
        expect(collectionListCss).not.toContain('darken(');
    });
});
