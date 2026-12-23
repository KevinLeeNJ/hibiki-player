import type { WebPlayerEngine } from '/@/renderer/features/player/audio-player/engine/web-player-engine';
// @vitest-environment jsdom
import type { ComponentProps } from 'react';

import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { WebPlayer } from '/@/renderer/features/player/audio-player/web-player';
import { PlayerRepeat, PlayerStatus, PlayerStyle } from '/@/shared/types/types';

const mock = vi.hoisted(() => ({
    emit: vi.fn(),
    next: vi.fn(),
    repeat: 'none',
    seek: vi.fn(),
    slot: 1,
    status: 'playing',
    timestamp: vi.fn(),
    transition: 'crossfade',
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: String }) }));
vi.mock('/@/renderer/events/event-emitter', () => ({ eventEmitter: { emit: mock.emit } }));
vi.mock('/@/renderer/features/player/audio-player/engine/web-player-engine', () => ({
    WebPlayerEngine: () => null,
}));
vi.mock('/@/renderer/features/player/audio-player/hooks/use-player-events', () => ({
    usePlayerEvents: (handlers: { onPlayerSeekToTimestamp: () => void }) =>
        mock.seek.mockImplementation(handlers.onPlayerSeekToTimestamp),
}));
vi.mock('/@/renderer/features/player/audio-player/hooks/use-stream-url', () => ({
    useSongUrl: () => '',
}));
vi.mock('/@/renderer/features/player/context/player-context', () => ({ usePlayer: () => ({}) }));
vi.mock('/@/renderer/features/player/hooks/use-webaudio', () => ({ useWebAudio: () => ({}) }));
vi.mock('/@/shared/components/toast/toast', () => ({ toast: {} }));
vi.mock('/@/renderer/store', () => ({
    useMpvSettings: () => ({}),
    usePlaybackSettings: () => ({}),
    usePlayerActions: () => ({ mediaAutoNext: mock.next, setTimestamp: mock.timestamp }),
    usePlayerData: () => ({ num: mock.slot, player1: {}, player2: {}, status: mock.status }),
    usePlayerMuted: () => false,
    usePlayerProperties: () => ({ crossfadeDuration: 5, transitionType: mock.transition }),
    usePlayerRepeat: () => mock.repeat,
    usePlayerStoreBase: { getState: () => ({ player: { index: 3, status: mock.status } }) },
    usePlayerVolume: () => 40,
}));

function renderPlayer(slot: 1 | 2) {
    mock.slot = slot;
    const { result, unmount } = renderHook(WebPlayer);
    const props = () => result.current.props as ComponentProps<typeof WebPlayerEngine>;
    const create = () => {
        const media = { duration: 100, pause: vi.fn(), play: vi.fn(async () => {}) };
        const ref = { getInternalPlayer: () => media, seekTo: vi.fn() };
        return { media, ref, setVolume: vi.fn() };
    };
    const active = create();
    const inactive = create();
    const engine = {
        pause: vi.fn(),
        player1: () => (slot === 1 ? active : inactive),
        player2: () => (slot === 2 ? active : inactive),
        setVolume: vi.fn(),
    };
    Object.assign(props().playerRef, { current: engine });
    const progress = (playedSeconds: number, number: 1 | 2 = slot) =>
        act(() =>
            props()[`onProgressPlayer${number}`]({ played: playedSeconds / 100, playedSeconds }),
        );
    return { active, engine, inactive, progress, props, unmount };
}
beforeEach(() => {
    vi.clearAllMocks();
    mock.repeat = PlayerRepeat.NONE;
    mock.transition = PlayerStyle.CROSSFADE;
    mock.status = PlayerStatus.PLAYING;
});

it.each([1, 2] as const)(
    'crossfades slot %i into the other slot and restores volume before a seek',
    (slot) => {
        const { active, inactive, progress, unmount } = renderPlayer(slot);
        progress(96);
        expect(inactive.media.play).toHaveBeenCalledOnce();
        expect(inactive.setVolume).toHaveBeenCalledWith(0);
        act(() => {
            mock.seek({ timestamp: 0.5 });
        });
        expect(active.setVolume).toHaveBeenCalledWith(40);
        expect(inactive.media.pause).toHaveBeenCalledOnce();
        expect(active.ref.seekTo).toHaveBeenCalledWith(0.5, 'seconds');
        unmount();
    },
);

it.each([1, 2] as const)(
    'uses only the active repeat slot %i for progress and pauses both on queue end',
    (slot) => {
        mock.repeat = PlayerRepeat.ONE;
        const { engine, progress, props, unmount } = renderPlayer(slot);
        progress(50, slot === 1 ? 2 : 1);
        progress(90);
        progress(1);
        expect(mock.timestamp.mock.calls).toEqual([[90], [1], [0]]);
        expect(mock.emit).toHaveBeenCalledWith('PLAYER_REPEATED', { index: 3 });
        mock.next.mockImplementationOnce(() => {
            mock.status = PlayerStatus.STOPPED;
        });
        act(() => props()[`onEndedPlayer${slot}`]());
        expect(engine.pause).toHaveBeenCalledOnce();
        expect(engine.setVolume).not.toHaveBeenCalled();
        unmount();
    },
);

it.each([1, 2] as const)(
    'starts gapless playback from slot %i only at the track boundary',
    (slot) => {
        mock.transition = PlayerStyle.GAPLESS;
        const { inactive, progress, unmount } = renderPlayer(slot);
        progress(99);
        expect(inactive.media.play).not.toHaveBeenCalled();
        progress(99.95);
        expect(inactive.media.play).toHaveBeenCalledOnce();
        unmount();
    },
);
