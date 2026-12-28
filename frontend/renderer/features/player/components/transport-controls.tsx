import { useTranslation } from 'react-i18next';

import { MainPlayButton, PlayerButton } from './player-button';

import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { usePlayerStatus } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { PlayerStatus } from '/@/shared/types/types';

interface TransportProps {
    disabled: boolean;
    showSkip: boolean;
    size: 'xl' | number;
}

export function TransportControls({ disabled, showSkip, size }: TransportProps) {
    const { t } = useTranslation();
    const { mediaNext, mediaPrevious, mediaSkipBackward, mediaSkipForward, mediaTogglePlayPause } =
        usePlayer();
    const status = usePlayerStatus();
    const mobile = size === 'xl';

    const trackButton = (direction: 'next' | 'previous') => {
        const next = direction === 'next';
        const label = next ? t('player.next') : t('player.previous');
        const action = next ? mediaNext : mediaPrevious;
        return (
            <PlayerButton
                aria-label={label}
                icon={
                    <Icon fill="default" icon={next ? 'mediaNext' : 'mediaPrevious'} size={size} />
                }
                onClick={(event) => action(event.altKey)}
                tooltip={{
                    label: mobile ? (
                        label
                    ) : (
                        <Stack gap="xs" justify="center">
                            <Text fw={500} ta="center">
                                {label}
                            </Text>
                            <Text fw={500} isMuted size="xs" ta="center">
                                {next ? t('player.nextAlbum') : t('player.previousAlbum')}
                            </Text>
                        </Stack>
                    ),
                    openDelay: 0,
                }}
                variant="secondary"
            />
        );
    };
    const skipButton = (context: 'back' | 'forward') =>
        showSkip && (
            <PlayerButton
                aria-label={t('player.skip', { context })}
                icon={
                    <Icon
                        fill="default"
                        icon={context === 'back' ? 'mediaStepBackward' : 'mediaStepForward'}
                        size={size}
                    />
                }
                onClick={context === 'back' ? mediaSkipBackward : mediaSkipForward}
                tooltip={{ label: t('player.skip', { context }), openDelay: 0 }}
                variant={mobile ? 'tertiary' : 'secondary'}
            />
        );
    return (
        <>
            {trackButton('previous')}
            {skipButton('back')}
            <MainPlayButton
                aria-label={status !== PlayerStatus.PLAYING ? t('player.play') : t('player.pause')}
                disabled={disabled}
                isPaused={status !== PlayerStatus.PLAYING}
                onClick={mediaTogglePlayPause}
                style={mobile ? { height: '50px', width: '50px' } : undefined}
            />
            {skipButton('forward')}
            {trackButton('next')}
        </>
    );
}
