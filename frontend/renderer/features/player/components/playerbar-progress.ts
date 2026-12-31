import {
    nativePlaybackTimeMs,
    subscribeNativePlaybackResync,
} from '/@/renderer/features/player/audio-player/native-playback-clock';
import { subscribePlayerSpeed, subscribePlayerStatus, usePlayerStoreBase } from '/@/renderer/store';
import { subscribePlayerProgress, useTimestampStoreBase } from '/@/renderer/store/timestamp.store';
import { PlayerStatus } from '/@/shared/types/types';

export function subscribePlayerbarProgress(
    duration: number,
    getWidth: () => number,
    paint: (seconds: number) => void,
    onMoving?: (moving: boolean) => void,
) {
    let timer: ReturnType<typeof setInterval> | undefined;
    const sync = () => {
        const ms = nativePlaybackTimeMs();
        paint(ms === undefined ? useTimestampStoreBase.getState().timestamp : ms / 1000);
    };
    const restart = () => {
        clearInterval(timer);
        sync();
        const { speed, status } = usePlayerStoreBase.getState().player;
        const moving = status === PlayerStatus.PLAYING && duration > 0;
        onMoving?.(moving);
        if (moving) timer = setInterval(sync, tickInterval(duration, getWidth(), speed));
    };
    restart();
    const unsubscribe = [
        subscribePlayerStatus(restart),
        subscribePlayerSpeed(restart),
        subscribeNativePlaybackResync(restart),
        subscribePlayerProgress(() => {
            if (nativePlaybackTimeMs() === undefined)
                paint(useTimestampStoreBase.getState().timestamp);
        }),
    ];
    return () => {
        clearInterval(timer);
        unsubscribe.forEach((dispose) => dispose());
    };
}

// Aim for one physical pixel of progress per tick, bounded to 100–300 ms.
function tickInterval(duration: number, width: number, speed: number) {
    const pixels = (width || 300) * (window.devicePixelRatio || 1);
    const rate = Number.isFinite(speed) && speed > 0 ? speed : 1;
    const msPerPixel = Math.floor((duration * 1000) / Math.max(1, pixels * rate));
    return Math.max(100, Math.min(300, msPerPixel));
}
