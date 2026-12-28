import { useTranslation } from 'react-i18next';

import styles from './center-controls.module.css';
import { PlayerButton } from './player-button';
import { PlayerbarSlider } from './playerbar-slider';
import { openShuffleAllModal } from './shuffle-all-modal';
import { TransportControls } from './transport-controls';

import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    useButtonSize,
    usePlayerRepeat,
    usePlayerShuffle,
    usePlayerSongProperties,
    useSkipButtons,
} from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { PlayerRepeat, PlayerShuffle } from '/@/shared/types/types';

export const CenterControls = () => {
    const { t } = useTranslation();
    const skip = useSkipButtons();
    const size = useButtonSize();
    const repeat = usePlayerRepeat();
    const shuffled = usePlayerShuffle() !== PlayerShuffle.NONE;
    const repeating = repeat !== PlayerRepeat.NONE;
    const { mediaStop, toggleRepeat, toggleShuffle } = usePlayer();
    const song = usePlayerSongProperties(['id']);
    const context = !repeating ? 'off' : repeat === PlayerRepeat.ALL ? 'all' : 'one';

    return (
        <>
            <div className={styles.controlsContainer}>
                <div className={styles.buttonsContainer}>
                    <PlayerButton
                        aria-label={t('player.stop')}
                        icon={<Icon fill="default" icon="mediaStop" size={size - 2} />}
                        onClick={() => mediaStop()}
                        tooltip={{ label: t('player.stop'), openDelay: 0 }}
                        variant="tertiary"
                    />
                    <PlayerButton
                        aria-label={
                            shuffled ? t('player.shuffle') : t('player.shuffle', { context: 'off' })
                        }
                        icon={
                            <Icon
                                color={shuffled ? 'primary' : 'default'}
                                icon="mediaShuffle"
                                size={size}
                            />
                        }
                        isActive={shuffled}
                        onClick={toggleShuffle}
                        tooltip={{
                            label: shuffled
                                ? t('player.shuffle')
                                : t('player.shuffle', { context: 'off' }),
                            openDelay: 0,
                        }}
                        variant="tertiary"
                    />
                    <TransportControls
                        disabled={song?.id === undefined}
                        showSkip={Boolean(skip?.enabled)}
                        size={size}
                    />
                    <PlayerButton
                        aria-label={t('player.repeat', { context })}
                        icon={
                            <Icon
                                fill={repeating ? 'primary' : 'default'}
                                icon={
                                    repeat === PlayerRepeat.ONE ? 'mediaRepeatOne' : 'mediaRepeat'
                                }
                                size={size}
                            />
                        }
                        isActive={repeating}
                        onClick={toggleRepeat}
                        tooltip={{ label: t('player.repeat', { context }), openDelay: 0 }}
                        variant="tertiary"
                    />
                    <PlayerButton
                        aria-label={t('form.shuffleAll.title')}
                        icon={<Icon fill="default" icon="mediaRandom" size={size} />}
                        onClick={() => openShuffleAllModal()}
                        tooltip={{ label: t('form.shuffleAll.title'), openDelay: 0 }}
                        variant="tertiary"
                    />
                </div>
            </div>
            <PlayerbarSlider />
        </>
    );
};
