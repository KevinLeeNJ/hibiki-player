import { memo } from 'react';

import styles from './mobile-fullscreen-player.module.css';
import { TransportControls } from './transport-controls';

import { QueueSong } from '/@/shared/types/domain-types';

export const MobileFullscreenPlayerControls = memo(
    ({ currentSong }: { currentSong?: QueueSong }) => (
        <div className={styles.controlsContainer}>
            <TransportControls disabled={currentSong?.id === undefined} showSkip size="xl" />
        </div>
    ),
);

MobileFullscreenPlayerControls.displayName = 'MobileFullscreenPlayerControls';
