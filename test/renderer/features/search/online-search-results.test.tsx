// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    biliPages: vi.fn(),
    search: vi.fn(),
}));

vi.mock('react-i18next', () => ({
    initReactI18next: {
        init: () => {},
        type: '3rdParty',
    },
    useTranslation: () => ({ t: (k: string) => k }),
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
    ActionIcon: ({ href }: { href?: string }) => <a href={href}>open</a>,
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

describe('OnlineSearchResults', () => {
    afterEach(() => {
        cleanup();
        mocks.search.mockReset();
        mocks.biliPages.mockReset();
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

        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={qc}>
                <MemoryRouter initialEntries={['/search/song?scope=online&query=晴天']}>
                    <OnlineSearchResults />
                </MemoryRouter>
            </QueryClientProvider>,
        );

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
});
