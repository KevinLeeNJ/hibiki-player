// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { LyricsSearchForm } from '/@/renderer/features/lyrics/components/lyrics-search-form';

const fixture = vi.hoisted(() => ({
    exportLyrics: vi.fn(),
    lines: [
        { startMs: 18000, text: 'First synchronized line' },
        { startMs: 20000, text: 'Last synchronized line' },
    ],
}));

vi.mock('/@/i18n/i18n', () => ({
    default: { on: vi.fn(), t: (key: string) => key },
    detectInitialLanguage: () => 'en',
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('/@/renderer/store', () => ({
    useLyricsDisplaySettings: () => ({}),
    useLyricsSettings: () => ({ alignment: 'left', delayMs: 0 }),
    usePlayerSong: () => undefined,
}));
vi.mock('/@/renderer/features/lyrics/components/lyrics-export-form', () => ({
    openLyricsExportModal: fixture.exportLyrics,
}));
vi.mock('/@/shared/components/scroll-area/scroll-area', () => ({
    ScrollArea: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('/@/renderer/features/lyrics/api/lyrics-api', () => ({
    lyricsQueries: {
        search: () => ({
            queryFn: async () => ({
                NetEase: [
                    {
                        artist: 'Artist',
                        id: 'timed',
                        name: 'Synchronized result',
                        source: 'NetEase',
                    },
                    { artist: 'Artist', id: 'plain', name: 'Plain result', source: 'NetEase' },
                    { artist: 'Artist', id: 'empty', name: 'Empty result', source: 'NetEase' },
                ],
            }),
            queryKey: ['search'],
        }),
        songLyricsByRemoteId: ({
            options,
            query,
        }: {
            options: { enabled: boolean };
            query: { remoteSongId?: string };
        }) => ({
            ...options,
            queryFn: async () => ({
                lyrics: {
                    lyrics:
                        query.remoteSongId === 'timed'
                            ? fixture.lines
                            : query.remoteSongId === 'plain'
                              ? 'Plain lyric line'
                              : [],
                },
            }),
            queryKey: ['preview', query.remoteSongId],
        }),
    },
}));

const queryClient = new QueryClient();

afterEach(() => {
    cleanup();
    queryClient.clear();
    vi.unstubAllGlobals();
});

it('previews every timed line, preserves timed export, and replaces the previous selection', async () => {
    vi.stubGlobal('React', { createElement });
    vi.stubGlobal('matchMedia', () => ({
        addEventListener: vi.fn(),
        matches: false,
        removeEventListener: vi.fn(),
    }));
    render(
        <MantineProvider>
            <QueryClientProvider client={queryClient}>
                <LyricsSearchForm name="Track" />
            </QueryClientProvider>
        </MantineProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /Synchronized result/ }));
    expect(await screen.findByText('First synchronized line')).toBeTruthy();
    expect(screen.getByText('Last synchronized line')).toBeTruthy();
    const exportButton = screen.getByRole('button', { name: 'form.lyricsExport.export' });
    fireEvent.click(exportButton);
    expect(fixture.exportLyrics).toHaveBeenCalledWith(
        expect.objectContaining({
            lyrics: expect.objectContaining({ lyrics: fixture.lines }),
            synced: true,
        }),
    );

    fireEvent.click(screen.getByRole('button', { name: /Plain result/ }));
    expect(await screen.findByText('Plain lyric line')).toBeTruthy();
    expect(screen.queryByText('First synchronized line')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Empty result/ }));
    expect(await screen.findByText('page.fullscreenPlayer.noLyrics')).toBeTruthy();
    expect(screen.queryByText('Plain lyric line')).toBeNull();
    expect(exportButton.hasAttribute('disabled')).toBe(true);
});
