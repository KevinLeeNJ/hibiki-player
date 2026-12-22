// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    addToQueueByData: vi.fn(),
    biliPages: vi.fn(),
    contextMenuCall: vi.fn(),
    currentSong: null as null | { id: string },
    playButtonBehavior: 'now',
    search: vi.fn(),
}));

vi.mock('react-i18next', () => ({
    initReactI18next: {
        init: () => {},
        type: '3rdParty',
    },
    useTranslation: () => ({ t: (k: string) => k }),
}));
vi.mock('/@/renderer/features/player/context/player-context', () => ({
    usePlayer: () => ({ addToQueueByData: mocks.addToQueueByData }),
}));
vi.mock('/@/renderer/features/context-menu/context-menu-controller', () => ({
    ContextMenuController: { call: mocks.contextMenuCall },
}));
vi.mock('/@/renderer/store', () => ({
    usePlayButtonBehavior: () => mocks.playButtonBehavior,
    usePlayerSong: () => mocks.currentSong,
}));
vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        getDesktopBridge: () => ({
            hostBridge: {
                streaming: {
                    biliPages: mocks.biliPages,
                    search: mocks.search,
                },
            },
            runtimeInfo: { host: 'tauri', isWindows: true },
        }),
        isDesktop: () => true,
    };
});
vi.mock('/@/shared/components/image/image', () => ({
    BaseImage: ({ src }: { src?: string }) => <img alt="" src={src} />,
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
vi.mock('/@/shared/components/icon/icon', () => ({
    Icon: ({ icon }: { icon: string }) => <span data-icon={icon} />,
}));
vi.mock('/@/shared/components/spinner/spinner', () => ({
    Spinner: () => <div>loading</div>,
}));
vi.mock('/@/shared/components/text/text', () => ({
    Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));

import { OnlineSearchResults } from '/@/renderer/features/search/components/online-search-results';
import { LibraryItem } from '/@/shared/types/domain-types';

const biliTrack = {
    album: null,
    albumId: null,
    artists: ['UP主'],
    cleanTitle: 'B站歌曲',
    coverUrl: 'https://i0.hdslb.com/bfs/archive/bili.jpg',
    durationMs: 200_000,
    extra: { bvid: 'BV1xx411c7mD' },
    id: 'BV1xx411c7mD',
    pageCount: 2,
    platform: 'bili' as const,
    qualities: [],
    title: 'B站歌曲',
    trackNumber: null,
    webUrl: 'https://www.bilibili.com/video/BV1xx411c7mD',
    year: 2024,
};

function renderWithRouter(url: string) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={qc}>
            <MemoryRouter initialEntries={[url]}>
                <OnlineSearchResults />
            </MemoryRouter>
        </QueryClientProvider>,
    );
}

describe('OnlineSearchResults', () => {
    afterEach(() => {
        cleanup();
        mocks.search.mockReset();
        mocks.biliPages.mockReset();
        mocks.addToQueueByData.mockReset();
        mocks.contextMenuCall.mockReset();
        mocks.currentSong = null;
    });

    it('renders online results and partial failure banner', async () => {
        mocks.search.mockResolvedValue({
            errors: [{ message: 'timeout', platform: 'kw' }],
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
                    qualities: [{ bitrateKbps: null, format: 'flac', label: 'FLAC' }],
                    title: '晴天',
                    trackNumber: 3,
                    webUrl: 'https://music.163.com/#/song?id=186016',
                    year: 2003,
                },
            ],
            page: 1,
        });

        renderWithRouter('/search/song?scope=online&query=晴天');

        await waitFor(() => {
            expect(screen.getByText('晴天')).toBeTruthy();
        });
        expect(screen.getByRole('table')).toBeTruthy();
        expect(screen.getByText('1')).toBeTruthy();
        expect(screen.getByText('周杰伦')).toBeTruthy();
        expect(screen.getByText('叶惠美')).toBeTruthy();
        expect(screen.getByText('FLAC')).toBeTruthy();
        expect(screen.getByText('2003')).toBeTruthy();
        expect(screen.getByText('#3')).toBeTruthy();
        expect(screen.getByText('setting.onlineSearch.partialFailure')).toBeTruthy();
    });

    it('supports direct play, double-click, context menu, and multi-part playback for bilibili', async () => {
        mocks.search.mockResolvedValue({
            errors: [],
            hasMore: false,
            items: [biliTrack],
            page: 1,
        });
        mocks.biliPages.mockResolvedValue([
            { cid: 111, durationSecs: 120, page: 1, part: 'Part One' },
            { cid: 222, durationSecs: 150, page: 2, part: 'Part Two' },
        ]);

        renderWithRouter('/search/song?scope=online&platform=bili&query=test');

        await waitFor(() => {
            expect(screen.getByText('B站歌曲')).toBeTruthy();
        });

        // Inline play button
        fireEvent.click(screen.getByRole('button', { name: 'setting.onlineSearch.playTrack' }));
        expect(mocks.addToQueueByData).toHaveBeenCalledTimes(1);
        expect(mocks.addToQueueByData.mock.calls[0][0][0].id).toBe('bili:BV1xx411c7mD');

        // Double click row
        const row = screen.getByTestId('online-track-bili-BV1xx411c7mD');
        fireEvent.doubleClick(row);
        expect(mocks.addToQueueByData).toHaveBeenCalledTimes(2);

        // Right-click opens shared SongContextMenu via ContextMenuController
        fireEvent.contextMenu(row);
        expect(mocks.contextMenuCall).toHaveBeenCalledTimes(1);
        expect(mocks.contextMenuCall.mock.calls[0][0].cmd.type).toBe(LibraryItem.SONG);
        expect(mocks.contextMenuCall.mock.calls[0][0].cmd.items[0].id).toBe('bili:BV1xx411c7mD');

        // Expand multi-part panel and play all parts
        fireEvent.click(screen.getByRole('button', { name: 'setting.onlineSearch.expandPages' }));
        await waitFor(() => {
            expect(screen.getByText('P1. Part One')).toBeTruthy();
        });

        fireEvent.click(screen.getByRole('button', { name: 'setting.onlineSearch.playAllParts' }));
        expect(mocks.addToQueueByData).toHaveBeenCalledTimes(3);
        const queuedParts = mocks.addToQueueByData.mock.calls[2][0];
        expect(queuedParts.map((s: { id: string }) => s.id)).toEqual([
            'bili:BV1xx411c7mD:111',
            'bili:BV1xx411c7mD:222',
        ]);
    });
});
