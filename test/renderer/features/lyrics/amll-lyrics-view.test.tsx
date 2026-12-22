// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AmllLyricsView } from '/@/renderer/features/lyrics/amll-lyrics-view';
import {
    clearNativePlaybackClock,
    updateNativePlaybackClock,
} from '/@/renderer/features/player/audio-player/native-playback-clock';
import { AudioSnapshot } from '/@/shared/backend/audio';
import { SynchronizedLyrics } from '/@/shared/types/domain-types';

const captured = vi.hoisted(() => ({
    props: [] as Array<{
        alignAnchor?: string;
        disabled?: boolean;
        enableBlur?: boolean;
        enableScale?: boolean;
        enableSpring?: boolean;
        lang?: string;
        lyricPlayer?: unknown;
        playing?: boolean;
        wordFadeWidth?: number;
    }>,
}));

vi.mock('@applemusic-like-lyrics/react', () => ({
    LyricPlayer: (props: {
        alignAnchor?: string;
        disabled?: boolean;
        enableBlur?: boolean;
        enableScale?: boolean;
        enableSpring?: boolean;
        lang?: string;
        lyricPlayer?: unknown;
        playing?: boolean;
        wordFadeWidth?: number;
    }) => {
        captured.props.push(props);
        return null;
    },
}));

vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        isDesktop: () => false,
    };
});

vi.mock('/@/renderer/store', () => {
    const state = { player: { speed: 1, status: 'playing' } };
    const usePlayerStoreBase = (selector: (s: typeof state) => unknown) => selector(state);
    usePlayerStoreBase.getState = () => state;
    return {
        subscribePlayerSpeed: () => () => {},
        subscribePlayerStatus: () => () => {},
        useLyricsDisplaySettings: () => ({}),
        useLyricsSettings: () => ({
            alignment: 'center',
            followScrollAlignment: 0,
            showMatch: false,
            showProvider: false,
        }),
        usePlaybackType: () => 'local',
        usePlayerActions: () => ({ mediaSeekToTimestamp: vi.fn() }),
        usePlayerStoreBase,
    };
});

vi.mock('/@/renderer/store/timestamp.store', () => ({
    subscribePlayerProgress: () => () => {},
    useTimestampStoreBase: { getState: () => ({ timestamp: 10 }) },
}));

const snapshot: AudioSnapshot = {
    buffering: false,
    duration: 30,
    ended: false,
    error: null,
    instanceId: 'track',
    outputLatencyMs: 10,
    paused: false,
    position: 10,
    queueRevision: 1,
    sampleRate: 48000,
    underruns: 0,
};

const lyrics: SynchronizedLyrics = [
    { startMs: 0, text: 'first line' },
    { startMs: 4000, text: 'second line' },
];

const lastPlaying = () => captured.props[captured.props.length - 1]?.playing;
const lastDisabled = () => captured.props[captured.props.length - 1]?.disabled;
const lastLyricPlayer = () => captured.props[captured.props.length - 1]?.lyricPlayer;

beforeEach(() => {
    captured.props.length = 0;
});

afterEach(() => {
    cleanup();
    clearNativePlaybackClock();
});

describe('AmllLyricsView playing gate', () => {
    it('pauses AMLL while the transport stalls even though status stays playing', () => {
        render(<AmllLyricsView lyrics={lyrics} />);
        act(() => updateNativePlaybackClock(snapshot, 1));
        expect(lastPlaying()).toBe(true);

        act(() => updateNativePlaybackClock({ ...snapshot, buffering: true }, 1));
        expect(lastPlaying()).toBe(false);

        act(() => updateNativePlaybackClock({ ...snapshot, position: 12 }, 1));
        expect(lastPlaying()).toBe(true);
    });

    it('pauses AMLL when the document is hidden (window minimized) and resumes on restore', () => {
        const hidden = vi.spyOn(document, 'hidden', 'get');
        hidden.mockReturnValue(false);
        try {
            render(<AmllLyricsView lyrics={lyrics} />);
            act(() => updateNativePlaybackClock(snapshot, 1));
            expect(lastPlaying()).toBe(true);
            expect(lastDisabled()).toBe(true);
            expect(lastLyricPlayer()).toBeUndefined();
            expect(captured.props.at(-1)).toMatchObject({
                alignAnchor: 'center',
                disabled: true,
                enableBlur: true,
                enableScale: true,
                enableSpring: true,
                wordFadeWidth: 0.5,
            });

            hidden.mockReturnValue(true);
            act(() => {
                document.dispatchEvent(new Event('visibilitychange'));
            });
            expect(lastPlaying()).toBe(false);
            expect(lastDisabled()).toBe(true);

            hidden.mockReturnValue(false);
            act(() => {
                document.dispatchEvent(new Event('visibilitychange'));
            });
            expect(lastPlaying()).toBe(true);
            expect(lastDisabled()).toBe(true);
        } finally {
            hidden.mockRestore();
        }
    });

    it('pauses AMLL when isActive is false and restores on true while keeping built-in RAF disabled', () => {
        const { rerender } = render(<AmllLyricsView isActive={false} lyrics={lyrics} />);
        act(() => updateNativePlaybackClock(snapshot, 1));
        expect(lastPlaying()).toBe(false);
        expect(lastDisabled()).toBe(true);

        rerender(<AmllLyricsView isActive lyrics={lyrics} />);
        expect(lastPlaying()).toBe(true);
        expect(lastDisabled()).toBe(true);
    });
});

it('tells AMLL which language the lyrics are in, so that Han characters use its design', () => {
    const { rerender } = render(<AmllLyricsView lyrics={[{ startMs: 0, text: '夜に駆ける' }]} />);
    expect(captured.props.at(-1)?.lang).toBe('ja');

    rerender(<AmllLyricsView lyrics={[{ startMs: 0, text: '夜曲' }]} />);
    expect(captured.props.at(-1)?.lang).toBe('zh-Hans');

    rerender(<AmllLyricsView lyrics={lyrics} />);
    expect(captured.props.at(-1)?.lang).toBeUndefined();
});

it('keeps AMLL layout containment, normal blend mode, and CSS edge fade without custom sweep patches', () => {
    const css = readFileSync(
        resolve(process.cwd(), 'frontend/renderer/features/lyrics/amll-lyrics-view.module.css'),
        'utf8',
    );
    expect(css).toContain('mix-blend-mode: normal;');
    expect(css).toContain('mask-image:');
    expect(css).toContain('contain: layout style;');
    expect(css).toContain('transition: background-color 0.25s;');
    expect(css).toContain('will-change: transform, opacity;');
    expect(css).not.toContain('hibiki-word-sweep');
    expect(css).not.toContain('hibiki-emphasize-glow');
    expect(css).not.toContain('--hibiki-line-blur');

    const lyricsCss = readFileSync(
        resolve(process.cwd(), 'frontend/renderer/features/lyrics/lyrics.module.css'),
        'utf8',
    );
    expect(lyricsCss).not.toContain('mask-image:');

    const unsyncedCss = readFileSync(
        resolve(
            process.cwd(),
            'frontend/renderer/features/lyrics/unsynchronized-lyrics.module.css',
        ),
        'utf8',
    );
    expect(unsyncedCss).toContain('mask-image:');
});

it('uses bold Apple Music-style sans-serif weights across lyrics, sub-lines, and credits', () => {
    const fontCss = readFileSync(
        resolve(process.cwd(), 'frontend/renderer/features/lyrics/lyrics-font.module.css'),
        'utf8',
    );
    expect(fontCss).toContain("'SF Pro Display'");
    expect(fontCss).toContain('sans-serif');
    expect(fontCss).toContain('font-weight: 700;');
    expect(fontCss).toContain('font-weight: 600;');

    const amllCss = readFileSync(
        resolve(process.cwd(), 'frontend/renderer/features/lyrics/amll-lyrics-view.module.css'),
        'utf8',
    );
    expect(amllCss).toMatch(/_bottomLine[\s\S]*font-weight: 500;/);
    expect(amllCss).toContain(":global(:root[data-mantine-color-scheme='light'])");
    expect(amllCss).not.toContain("[data-liquid-glass-fullscreen='true']");
    expect(amllCss).toContain('text-shadow: none;');
    expect(amllCss).not.toContain('text-shadow: 0 1px 10px rgb(255 255 255 / 45%);');
});
