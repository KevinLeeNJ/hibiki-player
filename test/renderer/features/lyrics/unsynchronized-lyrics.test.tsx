// @vitest-environment jsdom
import type { ReactNode } from 'react';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    gapUnsync: 0,
}));

vi.mock('/@/renderer/features/lyrics/api/lyrics-language', () => ({
    getLyricsLanguage: () => 'en',
}));
vi.mock('/@/renderer/features/lyrics/components/lyrics-scroll-content', () => ({
    LyricsScrollContent: ({ children, gap }: { children: ReactNode; gap: number }) => (
        <div data-gap={String(gap)} data-testid="lyrics-scroll-content">
            {children}
        </div>
    ),
}));
vi.mock('/@/renderer/features/lyrics/lyric-line', () => ({
    LyricLine: ({ text }: { text: string }) => <div>{text}</div>,
}));
vi.mock('/@/renderer/features/lyrics/lyrics-font', () => ({
    lyricsFontClass: 'lyrics-font',
}));
vi.mock('/@/renderer/store', () => ({
    useLyricsDisplaySettings: () => ({
        fontSize: 24,
        fontSizeUnsync: 20,
        gapUnsync: state.gapUnsync,
        paddingLeft: 0,
        paddingRight: 0,
    }),
    useLyricsSettings: () => ({
        alignment: 'center',
        showMatch: false,
        showProvider: false,
    }),
}));

import { UnsynchronizedLyrics } from '/@/renderer/features/lyrics/unsynchronized-lyrics';

describe('UnsynchronizedLyrics', () => {
    afterEach(cleanup);

    it('preserves gapUnsync when set to 0 instead of falling back to 24', () => {
        state.gapUnsync = 0;

        render(
            <UnsynchronizedLyrics
                artist="Artist"
                lyrics={'line 1\nline 2'}
                name="Song"
                remote={false}
                source="local"
            />,
        );

        expect(screen.getByTestId('lyrics-scroll-content').getAttribute('data-gap')).toBe('0');
    });
});
