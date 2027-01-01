import { describe, expect, it, vi } from 'vitest';

import { transitionControlDisabled } from '/@/renderer/features/player/hooks/use-transition-control-disabled';
import { PlayerStatus, PlayerStyle, PlayerType } from '/@/shared/types/types';

vi.mock('/@/renderer/store', () => ({
    usePlaybackType: () => PlayerType.LOCAL,
    usePlayerProperties: () => ({ transitionType: PlayerStyle.GAPLESS }),
    usePlayerStatus: () => PlayerStatus.PLAYING,
}));

const base = {
    playbackType: PlayerType.LOCAL,
    status: PlayerStatus.PLAYING,
    transitionType: PlayerStyle.GAPLESS,
};

describe('transitionControlDisabled', () => {
    it('keeps the style switch editable mid-song on the native engine', () => {
        expect(transitionControlDisabled({ ...base, kind: 'type' })).toBe(false);
    });

    it('gates crossfade style and duration on crossfade being selected', () => {
        expect(transitionControlDisabled({ ...base, kind: 'style' })).toBe(true);
        expect(transitionControlDisabled({ ...base, kind: 'duration' })).toBe(true);
        const crossfade = { ...base, transitionType: PlayerStyle.CROSSFADE };
        expect(transitionControlDisabled({ ...crossfade, kind: 'style' })).toBe(false);
        expect(transitionControlDisabled({ ...crossfade, kind: 'duration' })).toBe(false);
    });

    it('keeps native controls editable while paused too', () => {
        const paused = { ...base, status: PlayerStatus.PAUSED };
        expect(transitionControlDisabled({ ...paused, kind: 'type' })).toBe(false);
    });

    it('gates crossfade-only controls when playback style is none', () => {
        const none = { ...base, transitionType: PlayerStyle.NONE };
        expect(transitionControlDisabled({ ...none, kind: 'type' })).toBe(false);
        expect(transitionControlDisabled({ ...none, kind: 'style' })).toBe(true);
        expect(transitionControlDisabled({ ...none, kind: 'duration' })).toBe(true);
    });

    it('locks DLNA backends even while paused', () => {
        const dlna = {
            ...base,
            playbackType: PlayerType.DLNA,
            status: PlayerStatus.PAUSED,
            transitionType: PlayerStyle.CROSSFADE,
        };
        expect(transitionControlDisabled({ ...dlna, kind: 'type' })).toBe(true);
        expect(transitionControlDisabled({ ...dlna, kind: 'style' })).toBe(true);
    });
});
