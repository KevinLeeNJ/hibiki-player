import { usePlaybackType, usePlayerProperties, usePlayerStatus } from '/@/renderer/store';
import { PlayerStatus, PlayerStyle, PlayerType } from '/@/shared/types/types';

export type TransitionControlKind = 'duration' | 'style' | 'type';

/**
 * The Rust engine applies transition settings live through configure, so native local
 * playback keeps them editable mid-song; DLNA gates them when outside local playback.
 */
export const transitionControlDisabled = (args: {
    kind: TransitionControlKind;
    playbackType: PlayerType;
    status: PlayerStatus;
    transitionType: PlayerStyle;
}): boolean => {
    const crossfadeOnly = args.kind !== 'type' && args.transitionType !== PlayerStyle.CROSSFADE;
    if (args.playbackType === PlayerType.LOCAL) {
        return crossfadeOnly;
    }
    return (
        crossfadeOnly ||
        args.status === PlayerStatus.PLAYING ||
        args.playbackType === PlayerType.DLNA
    );
};

export const useTransitionControlDisabled = (kind: TransitionControlKind): boolean => {
    const playbackType = usePlaybackType();
    const status = usePlayerStatus();
    const { transitionType } = usePlayerProperties();
    return transitionControlDisabled({ kind, playbackType, status, transitionType });
};
