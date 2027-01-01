// @vitest-environment jsdom
import type { ReactNode } from 'react';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FullScreenPlayerQueue } from '/@/renderer/features/player/components/full-screen-player-queue';

const state = vi.hoisted(() => ({
    activeTab: 'queue',
    lyricsMountCount: 0,
    lyricsProps: [] as Array<{ isActive?: boolean }>,
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('motion/react', () => ({
    AnimatePresence: ({ children }: { children: ReactNode }) => children,
    motion: {
        create: <T,>(Component: T) => Component,
        div: ({ children, className }: { children: ReactNode; className?: string }) => (
            <div className={className}>{children}</div>
        ),
    },
}));

vi.mock('/@/renderer/features/lyrics/lyrics', async () => {
    const React = await import('react');
    return {
        Lyrics: ({ isActive }: { isActive?: boolean }) => {
            React.useEffect(() => {
                state.lyricsMountCount += 1;
            }, []);
            state.lyricsProps.push({ isActive });
            return <div data-active={String(isActive)} data-testid="lyrics-view" />;
        },
    };
});

vi.mock('/@/renderer/features/now-playing/components/play-queue', () => ({
    PlayQueue: () => <div data-testid="play-queue" />,
}));

vi.mock('/@/renderer/features/player/components/full-screen-similar-songs', () => ({
    FullScreenSimilarSongs: () => <div data-testid="similar-songs" />,
}));

vi.mock('/@/renderer/features/player/hooks/use-visualizer-audio-enabled', () => ({
    useVisualizerAudioEnabled: () => false,
}));

vi.mock('/@/renderer/features/player/hooks/use-visualizer-exclusive-blocked', () => ({
    useVisualizerExclusiveBlocked: () => false,
}));

vi.mock('/@/renderer/store', () => ({
    useListSettings: () => ({ table: { enableHeader: false } }),
    useSettingsStore: (selector: (s: { visualizer: { type: string } }) => unknown) =>
        selector({ visualizer: { type: 'audiomotionanalyzer' } }),
}));

vi.mock('/@/renderer/store/full-screen-player.store', () => ({
    useFullScreenPlayerStore: (selector?: (s: { activeTab: string }) => unknown) => {
        const snapshot = { activeTab: state.activeTab };
        return selector ? selector(snapshot) : snapshot;
    },
    useFullScreenPlayerStoreActions: () => ({ setStore: vi.fn() }),
}));

afterEach(() => {
    cleanup();
    state.activeTab = 'queue';
    state.lyricsMountCount = 0;
    state.lyricsProps.length = 0;
});

describe('FullScreenPlayerQueue', () => {
    it('keeps Lyrics mounted when switching between queue and lyrics tabs and toggles isActive', () => {
        state.activeTab = 'queue';
        const { rerender } = render(<FullScreenPlayerQueue />);

        expect(state.lyricsMountCount).toBe(1);
        expect(screen.getByTestId('lyrics-view').getAttribute('data-active')).toBe('false');
        expect(screen.getByTestId('play-queue')).toBeTruthy();

        state.activeTab = 'lyrics';
        rerender(<FullScreenPlayerQueue />);

        expect(state.lyricsMountCount).toBe(1);
        expect(screen.getByTestId('lyrics-view').getAttribute('data-active')).toBe('true');

        state.activeTab = 'queue';
        rerender(<FullScreenPlayerQueue />);

        expect(state.lyricsMountCount).toBe(1);
        expect(screen.getByTestId('lyrics-view').getAttribute('data-active')).toBe('false');
    });

    it('pauses Lyrics when collapsed and unmounts PlayQueue when hidden without unmounting Lyrics', () => {
        state.activeTab = 'lyrics';
        const { rerender } = render(<FullScreenPlayerQueue isExpanded isVisible />);

        expect(state.lyricsMountCount).toBe(1);
        expect(screen.getByTestId('lyrics-view').getAttribute('data-active')).toBe('true');

        rerender(<FullScreenPlayerQueue isExpanded={false} isVisible />);
        expect(screen.getByTestId('lyrics-view').getAttribute('data-active')).toBe('false');

        state.activeTab = 'queue';
        rerender(<FullScreenPlayerQueue isExpanded={false} isVisible />);
        expect(screen.getByTestId('play-queue')).toBeTruthy();

        rerender(<FullScreenPlayerQueue isExpanded={false} isVisible={false} />);
        expect(screen.queryByTestId('play-queue')).toBeNull();
        expect(state.lyricsMountCount).toBe(1);
        expect(screen.getByTestId('lyrics-view')).toBeTruthy();
    });

    it('keeps Lyrics inactive while expanded is true and isVisible is false until visible becomes true', () => {
        state.activeTab = 'lyrics';
        const { rerender } = render(<FullScreenPlayerQueue isExpanded isVisible={false} />);
        expect(screen.getByTestId('lyrics-view').getAttribute('data-active')).toBe('false');

        rerender(<FullScreenPlayerQueue isExpanded isVisible />);
        expect(screen.getByTestId('lyrics-view').getAttribute('data-active')).toBe('true');
    });
});
