// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AmllLyricsView } from './amll-lyrics-view';

import {
    clearNativePlaybackClock,
    updateNativePlaybackClock,
} from '/@/renderer/features/player/audio-player/native-playback-clock';
import { AudioSnapshot } from '/@/shared/backend/audio';
import { SynchronizedLyrics } from '/@/shared/types/domain-types';

const captured = vi.hoisted(() => ({
    props: [] as Array<{ disabled?: boolean; lang?: string; playing?: boolean }>,
}));

vi.mock('@applemusic-like-lyrics/react', () => ({
    LyricPlayer: (props: { disabled?: boolean; lang?: string; playing?: boolean }) => {
        captured.props.push(props);
        return null;
    },
}));

vi.mock('is-electron', () => ({ default: () => false }));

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
            expect(lastDisabled()).toBe(false);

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
            expect(lastDisabled()).toBe(false);
        } finally {
            hidden.mockRestore();
        }
    });

    it('pauses and disables AMLL when isActive is false and restores on true', () => {
        const { rerender } = render(<AmllLyricsView isActive={false} lyrics={lyrics} />);
        act(() => updateNativePlaybackClock(snapshot, 1));
        expect(lastPlaying()).toBe(false);
        expect(lastDisabled()).toBe(true);

        rerender(<AmllLyricsView isActive lyrics={lyrics} />);
        expect(lastPlaying()).toBe(true);
        expect(lastDisabled()).toBe(false);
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
