/*
 * From Uiverse.io by catraco - https://uiverse.io/catraco/wet-rabbit-81
 * MIT License, Copyright (c) catraco, catraco (Catraco), catraco (Catraco)
 */
import type { CSSProperties } from 'react';

import { LuPause, LuPlay } from 'react-icons/lu';

import styles from './play-pause-toggle-icon.module.css';

export interface PlayPauseToggleIconProps {
    isPaused?: boolean;
    size?: number | string;
}

export const PlayPauseToggleIcon = ({ isPaused = true, size }: PlayPauseToggleIconProps) => {
    const style = size
        ? ({
              '--uiverse-play-size': typeof size === 'number' ? `${size}px` : size,
          } as CSSProperties)
        : undefined;

    return (
        <span aria-hidden="true" className={styles.container} style={style}>
            <input
                checked={!isPaused}
                className={styles.input}
                readOnly
                tabIndex={-1}
                type="checkbox"
            />
            <LuPlay className={styles.play} />
            <LuPause className={styles.pause} />
        </span>
    );
};
