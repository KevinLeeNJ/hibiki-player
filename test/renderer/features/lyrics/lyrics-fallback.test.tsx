// @vitest-environment jsdom
import type { ReactNode } from 'react';

import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { queryKeys } from '/@/renderer/api/query-keys';
import { lyricsQueries } from '/@/renderer/features/lyrics/api/lyrics-api';
import { Lyrics } from '/@/renderer/features/lyrics/lyrics';
import { queryClient } from '/@/renderer/lib/react-query';
import { logger } from '/@/renderer/utils/logger';
import { LyricSource, QueueSong, RemoteLyricsAutoResult } from '/@/shared/types/domain-types';

const fixture = vi.hoisted(() => ({
    getBinding: vi.fn(),
    remote: vi.fn(),
    remoteById: vi.fn(),
    setBinding: vi.fn(),
    settings: { fetch: true, preferLocalLyrics: false, sources: [] as LyricSource[] },
    song: { _serverId: 'library', id: 'track', lyrics: '', name: 'Track' },
    structured: vi.fn(),
}));

vi.mock('/@/renderer/api', () => ({
    api: { controller: { getStructuredLyrics: fixture.structured } },
}));
vi.mock('/@/shared/api/utils', () => ({ hasFeature: () => true }));
vi.mock('/@/renderer/store', () => ({
    getServerById: () => ({ name: 'Library' }),
    useLyricsSettings: () => fixture.settings,
    usePlayerSong: () => fixture.song,
    useSettingsStore: { getState: () => ({ lyrics: fixture.settings }) },
}));
vi.mock('/@/renderer/lib/react-query', async () => {
    const { QueryClient } = await import('@tanstack/react-query');
    return { queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }) };
});
vi.mock('/@/renderer/utils/logger', () => ({ logger: { warn: vi.fn() } }));
vi.mock('/@/renderer/events/event-emitter', () => ({
    eventEmitter: { emit: vi.fn(), off: vi.fn() },
}));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('motion/react', () => ({
    AnimatePresence: ({ children }: { children: ReactNode }) => children,
    motion: {
        div: ({ animate, children }: { animate: { opacity: number }; children: ReactNode }) => (
            <div style={{ opacity: animate.opacity }}>{children}</div>
        ),
    },
}));
vi.mock('/@/renderer/features/lyrics/amll-lyrics-view', () => ({
    AmllLyricsView: ({ lyrics }: { lyrics: { text: string }[] }) => <div>{lyrics[0]?.text}</div>,
}));
vi.mock('/@/renderer/features/lyrics/unsynchronized-lyrics', () => ({
    UnsynchronizedLyrics: ({ lyrics }: { lyrics: string }) => <div>{lyrics}</div>,
}));
vi.mock('/@/renderer/features/lyrics/lyrics-actions', () => ({ LyricsActions: () => null }));
vi.mock('/@/renderer/features/lyrics/components/lyrics-export-form', () => ({
    openLyricsExportModal: vi.fn(),
}));
vi.mock('/@/renderer/features/lyrics/utils/open-lyrics-settings-modal', () => ({
    openLyricsSettingsModal: vi.fn(),
}));
vi.mock('/@/renderer/features/lyrics/api/lyric-translate', () => ({ translateLyrics: vi.fn() }));
vi.mock('/@/renderer/features/lyrics/hooks/use-furigana-lyrics', () => ({
    useFuriganaLyrics: () => ({}),
    useRomajiLyrics: () => ({}),
    useSyncedRomajiLyrics: () => ({}),
}));
vi.mock('/@/renderer/features/player/audio-player/hooks/use-player-events', () => ({
    usePlayerEvents: vi.fn(),
}));
vi.mock('/@/renderer/features/radio/hooks/use-radio-player', () => ({
    useIsRadioActive: () => false,
}));
vi.mock('/@/renderer/features/shared/components/component-error-boundary', () => ({
    ComponentErrorBoundary: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('/@/shared/components/action-icon/action-icon', () => ({ ActionIcon: () => null }));
vi.mock('/@/shared/components/center/center', () => ({
    Center: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('/@/shared/components/group/group', () => ({
    Group: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('/@/shared/components/text/text', () => ({
    Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock('/@/shared/components/spinner/spinner', () => ({
    Spinner: () => <div role="status">Loading</div>,
}));
vi.mock('/@/shared/hooks/use-local-storage', () => ({
    useLocalStorage: <T,>({ defaultValue }: { defaultValue: T }) => [defaultValue, vi.fn()],
}));

const noLyrics = 'page.fullscreenPlayer.noLyrics';
const tlsError = new Error('Client network socket disconnected before secure TLS connection');
const query = () =>
    lyricsQueries.songLyrics(
        { query: { songId: fixture.song.id }, serverId: fixture.song._serverId },
        fixture.song as QueueSong,
    );
const lyricsView = (fadeOutNoLyricsMessage = false) => (
    <QueryClientProvider client={queryClient}>
        <Lyrics fadeOutNoLyricsMessage={fadeOutNoLyricsMessage} />
    </QueryClientProvider>
);
const renderLyrics = () => render(lyricsView());

beforeEach(() => {
    vi.resetAllMocks();
    fixture.settings.sources = [];
    fixture.song = { ...fixture.song, id: 'track', lyrics: '' };
    fixture.structured.mockResolvedValue([]);
    fixture.getBinding.mockResolvedValue(null);
    fixture.remote.mockResolvedValue({ fallbacks: [], result: null });
    Object.defineProperty(window, 'api', {
        configurable: true,
        value: {
            hostBridge: {
                lyrics: {
                    getLyricsBinding: fixture.getBinding,
                    getRemoteLyricsByRemoteId: fixture.remoteById,
                    getRemoteLyricsBySong: fixture.remote,
                    setLyricsBinding: fixture.setBinding,
                },
            },
        },
    });
});

afterEach(() => {
    cleanup();
    queryClient.clear();
});

it('shows the embedded LRC when both the library request and external lyrics fail', async () => {
    fixture.song.lyrics = '[00:01.50]Embedded line';
    fixture.structured.mockRejectedValue(new Error('Library unavailable'));
    fixture.remote.mockRejectedValue(tlsError);
    renderLyrics();

    await screen.findByText('Embedded line');
    await waitFor(() =>
        expect(logger.warn).toHaveBeenCalledWith('Automatic lyrics request failed', {
            error: tlsError,
        }),
    );
    expect(screen.getByText('Embedded line')).toBeTruthy();
    expect(screen.queryByText(noLyrics)).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
});

it('renders no lyrics only after the remote lookup settles when there is no same-song fallback', async () => {
    const remote = Promise.withResolvers<RemoteLyricsAutoResult>();
    fixture.remote.mockReturnValue(remote.promise);
    renderLyrics();

    await waitFor(() => expect(fixture.remote).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('status')).toBeTruthy();
    expect(screen.queryByText(noLyrics)).toBeNull();
    await act(async () => remote.resolve({ fallbacks: [], result: null }));
    await screen.findByText(noLyrics);
});

it('keeps same-song lyrics visible during refetch and falls back to the tags when it fails', async () => {
    fixture.song.lyrics = 'Embedded fallback';
    fixture.structured.mockResolvedValueOnce([
        { lang: 'zh', lyrics: 'Library lyrics', synced: false },
    ]);
    renderLyrics();
    await screen.findByText('Library lyrics');

    const request = Promise.withResolvers<unknown>();
    fixture.structured.mockReturnValueOnce(request.promise);
    act(() => {
        void queryClient.invalidateQueries({ queryKey: query().queryKey });
    });
    await waitFor(() => expect(fixture.structured).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Library lyrics')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
    await act(async () => request.reject(new Error('Library unavailable')));
    await screen.findByText('Embedded fallback');
});

it('uses same-song lyrics when the selected Kugou request rejects', async () => {
    fixture.song.lyrics = 'Track tag';
    await queryClient.fetchQuery(query());
    queryClient.setQueryData(
        query().queryKey,
        (previous) =>
            previous && {
                ...previous,
                bindingSaved: false,
                overrideSelection: {
                    artist: 'Artist',
                    id: 'kugou-track',
                    name: 'Track',
                    remote: true,
                    source: LyricSource.KUGOU,
                },
            },
    );
    fixture.remoteById.mockRejectedValue(tlsError);
    renderLyrics();
    await waitFor(() => expect(fixture.remoteById).toHaveBeenCalledTimes(1));
    await waitFor(() =>
        expect(logger.warn).toHaveBeenCalledWith('Selected lyrics request failed', {
            error: tlsError,
            source: LyricSource.KUGOU,
        }),
    );
    expect(screen.getByText('Track tag')).toBeTruthy();
    expect(screen.queryByText(noLyrics)).toBeNull();
});

it('shows the manually selected lyrics stored for this song instead of searching again', async () => {
    fixture.song.lyrics = 'Track tag';
    fixture.getBinding.mockResolvedValue({
        offsetMs: 40,
        selection: {
            artist: 'Artist',
            id: 'kugou-track',
            name: 'Track',
            remote: true,
            source: LyricSource.KUGOU,
        },
    });
    fixture.remoteById.mockResolvedValue({
        lyrics: {
            lyrics: [{ startMs: 0, text: 'Chosen line' }],
            remote: true,
            source: LyricSource.KUGOU,
        },
        romanization: null,
        translation: null,
    });
    renderLyrics();

    await screen.findByText('Chosen line');
    expect(fixture.remote).not.toHaveBeenCalled();
    expect(fixture.setBinding).not.toHaveBeenCalled();
});

it('still upgrades embedded lyrics when a valid synchronized result is returned immediately', async () => {
    fixture.song.lyrics = 'Embedded fallback';
    fixture.remote.mockResolvedValue({
        fallbacks: [],
        result: {
            lyrics: {
                lyrics: [{ startMs: 0, text: 'Provider line' }],
                remote: true,
                source: LyricSource.KUGOU,
                timingGranularity: 'line',
            },
            romanization: null,
            translation: null,
        },
    });
    renderLyrics();

    await screen.findByText('Provider line');
    expect(screen.queryByText(noLyrics)).toBeNull();
});

it.each(Object.values(LyricSource))(
    'clears the previous song when %s has no match and uses only the new song fallback',
    async (source) => {
        fixture.settings.sources = [source];
        fixture.song.lyrics = 'Previous song lyrics';
        const view = renderLyrics();
        await screen.findByText('Previous song lyrics');

        fixture.song = { ...fixture.song, id: 'next-track', lyrics: 'Next song tag' };
        view.rerender(lyricsView());
        expect(screen.queryByText('Previous song lyrics')).toBeNull();
        await screen.findByText('Next song tag');
        await waitFor(() =>
            expect(fixture.remote).toHaveBeenCalledWith(
                expect.not.objectContaining({ id: expect.anything() }),
                expect.objectContaining({ sources: [source] }),
                expect.objectContaining({ songId: 'next-track' }),
            ),
        );
        expect(screen.queryByText(noLyrics)).toBeNull();

        fixture.song = { ...fixture.song, id: 'track-without-lyrics', lyrics: '' };
        view.rerender(lyricsView());
        expect(screen.queryByText('Next song tag')).toBeNull();
        await screen.findByText(noLyrics);
        expect(fixture.remote).toHaveBeenCalledWith(
            expect.not.objectContaining({ id: expect.anything() }),
            expect.objectContaining({ sources: [source] }),
            expect.objectContaining({ songId: 'track-without-lyrics' }),
        );
    },
);

it('shows a fresh no-lyrics message after switching between two lyricless tracks', async () => {
    const view = render(lyricsView(true));
    const previousMessage = await screen.findByText(noLyrics);
    await waitFor(
        () => expect(previousMessage.closest<HTMLElement>('div[style]')?.style.opacity).toBe('0'),
        { timeout: 4000 },
    );

    fixture.song = { ...fixture.song, id: 'another-track-without-lyrics' };
    view.rerender(lyricsView(true));
    expect(screen.queryByText(noLyrics)).toBeNull();
    const nextMessage = await screen.findByText(noLyrics);
    expect(nextMessage.closest<HTMLElement>('div[style]')?.style.opacity).toBe('1');
});

it('defers mounting AmllLyricsView until deferInteractiveRenderMs elapses while querying immediately', async () => {
    fixture.song.lyrics = '[00:01.50]Deferred line';
    render(
        <QueryClientProvider client={queryClient}>
            <Lyrics deferInteractiveRenderMs={120} fadeOutNoLyricsMessage={false} />
        </QueryClientProvider>,
    );

    await waitFor(() => expect(fixture.structured).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Deferred line')).toBeNull();

    await screen.findByText('Deferred line');
});

it('renders cached song lyrics immediately on song switch without debounce delay', async () => {
    fixture.song = { ...fixture.song, id: 'cached-track', lyrics: '' };
    queryClient.setQueryData(
        queryKeys.songs.lyrics(fixture.song._serverId, { songId: 'cached-track' }),
        {
            bindingSaved: true,
            local: null,
            overrideData: null,
            overrideSelection: null,
            remoteAuto: {
                lyrics: {
                    lyrics: [{ startMs: 0, text: 'Prefetched cached line' }],
                    remote: true,
                    source: LyricSource.NETEASE,
                    timingGranularity: 'word',
                },
                romanization: null,
                translation: null,
            },
            selected: {
                lyrics: [{ startMs: 0, text: 'Prefetched cached line' }],
                remote: true,
                source: LyricSource.NETEASE,
                timingGranularity: 'word',
            },
            selectedOffsetMs: null,
            selectedRomanization: null,
            selectedStructuredIndex: 0,
            selectedSynced: true,
            selectedTranslation: null,
            suppressRemoteAuto: false,
        },
    );

    const view = renderLyrics();
    expect(screen.getByText('Prefetched cached line')).toBeTruthy();

    fixture.song = { ...fixture.song, id: 'uncached-track', lyrics: '' };
    view.rerender(lyricsView());
    expect(screen.queryByText('Prefetched cached line')).toBeNull();

    fixture.song = { ...fixture.song, id: 'cached-track', lyrics: '' };
    view.rerender(lyricsView());
    expect(screen.getByText('Prefetched cached line')).toBeTruthy();
});

it('does not drop pendingSongId when song metadata updates before the 120ms fetch debounce fires', async () => {
    fixture.song = { _serverId: 'library', id: 'track-a', lyrics: 'Lyrics A', name: 'Track A' };
    const view = renderLyrics();
    await screen.findByText('Lyrics A');

    fixture.song = { _serverId: '', id: 'track-b', lyrics: 'Lyrics B', name: 'Track B' };
    view.rerender(lyricsView());

    fixture.song = { _serverId: 'library', id: 'track-b', lyrics: 'Lyrics B', name: 'Track B' };
    view.rerender(lyricsView());

    await screen.findByText('Lyrics B');
});
