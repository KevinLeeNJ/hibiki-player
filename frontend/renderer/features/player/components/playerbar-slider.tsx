import clsx from 'clsx';
import formatDuration from 'format-duration';
import { forwardRef, lazy, memo, Suspense } from 'react';

import { PlayerbarSeekSlider } from './playerbar-seek-slider';
import styles from './playerbar-slider.module.css';

import { ScrobbleStatus } from '/@/renderer/features/player/components/scrobble-status';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import {
    useAppStore,
    useAppStoreActions,
    usePlayerSong,
    usePlayerTimestamp,
} from '/@/renderer/store';
import { PlayerbarSliderType, usePlayerbarSlider } from '/@/renderer/store/settings.store';
import { Slider, SliderProps } from '/@/shared/components/slider/slider';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Text } from '/@/shared/components/text/text';
import { PlaybackSelectors } from '/@/shared/constants/playback-selectors';

const PlayerbarWaveform = lazy(async () => {
    if (getDesktopBridge()?.hostBridge?.waveform) {
        return { default: (await import('./native-playerbar-waveform')).NativePlayerbarWaveform };
    }
    return { default: (await import('./playerbar-waveform')).PlayerbarWaveform };
});

const RemainingDuration = memo(({ songDuration }: { songDuration: number }) => {
    const currentTime = usePlayerTimestamp();
    return <>{formatDuration((currentTime - songDuration) * 1000 || 0)}</>;
});

RemainingDuration.displayName = 'RemainingDuration';

export const PlayerbarSlider = () => {
    const currentSong = usePlayerSong();
    const playerbarSlider = usePlayerbarSlider();

    const songDuration = currentSong?.duration ? currentSong.duration / 1000 : 0;
    const formattedDuration = formatDuration(songDuration * 1000 || 0);

    const showTimeRemaining = useAppStore((state) => state.showTimeRemaining);
    const { setShowTimeRemaining } = useAppStoreActions();

    const isWaveform = playerbarSlider?.type === PlayerbarSliderType.WAVEFORM;

    return (
        <>
            <div className={styles.sliderContainer}>
                <div className={styles.sliderValueWrapper}>
                    <ScrobbleStatus />
                </div>
                <div className={styles.sliderWrapper}>
                    {isWaveform && currentSong ? (
                        <Suspense fallback={<Spinner />}>
                            <PlayerbarWaveform />
                        </Suspense>
                    ) : (
                        <PlayerbarSeekSlider max={songDuration} min={0} />
                    )}
                </div>
                <div className={styles.sliderValueWrapper}>
                    <Text
                        className={PlaybackSelectors.totalDuration}
                        fw={600}
                        isMuted
                        isNoSelect
                        onClick={(e) => {
                            setShowTimeRemaining(!showTimeRemaining);
                            e.stopPropagation();
                        }}
                        role="button"
                        size="xs"
                        style={{ cursor: 'pointer', userSelect: 'none' }}
                    >
                        {showTimeRemaining ? (
                            <RemainingDuration songDuration={songDuration} />
                        ) : (
                            formattedDuration
                        )}
                    </Text>
                </div>
            </div>
        </>
    );
};

export const CustomPlayerbarSlider = forwardRef<HTMLDivElement, SliderProps>(
    ({ classNames, ...props }, ref) => {
        const min = props.min ?? 0;
        const currentValue = props.value ?? props.defaultValue ?? min;
        const isCompositedSeek = Boolean(
            (props as Record<string, unknown>)['data-composited-seek'],
        );
        const isAtZero =
            !isCompositedSeek && (!Number.isFinite(currentValue) || currentValue <= min);
        const resolvedClassNames =
            classNames && typeof classNames === 'object' ? classNames : undefined;

        return (
            <Slider
                classNames={{
                    bar: styles.bar,
                    label: styles.label,
                    thumb: styles.thumb,
                    ...resolvedClassNames,
                    root: clsx(styles.root, isAtZero && styles.zero, resolvedClassNames?.root),
                }}
                data-zero={isAtZero ? 'true' : undefined}
                ref={ref}
                {...props}
                size={6}
            />
        );
    },
);

CustomPlayerbarSlider.displayName = 'CustomPlayerbarSlider';
