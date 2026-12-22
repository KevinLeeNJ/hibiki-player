import { BackgroundRender } from '@applemusic-like-lyrics/react';
import { memo } from 'react';

import styles from './amll-background.module.css';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { useDocumentVisible } from '/@/renderer/hooks/use-document-visible';
import { usePlayerSong, usePlayerStoreBase } from '/@/renderer/store';
import { LibraryItem } from '/@/shared/types/domain-types';
import { PlayerStatus } from '/@/shared/types/types';

/**
 * Cover-driven Apple Music fluid background for the fullscreen player.
 * Replaces the static cover + blur stack when dynamic background is enabled.
 * AMLL pauses the fluid motion while playback is paused or the window is hidden
 * and disposes its WebGL resources on unmount (fullscreen exit). Reduced-motion
 * / low-perf callers fall back to the static cover instead of mounting this component.
 */
export const AmllBackground = memo(() => {
    const currentSong = usePlayerSong();
    const status = usePlayerStoreBase((state) => state.player.status);
    const isVisible = useDocumentVisible();
    const albumUrl = useItemImageUrl({
        id: currentSong?.imageId || undefined,
        imageUrl: currentSong?.imageId ? undefined : currentSong?.imageUrl || undefined,
        itemType: LibraryItem.SONG,
        serverId: currentSong?._serverId,
        type: 'itemCard',
    });

    return (
        <div className={styles.background}>
            <BackgroundRender
                album={albumUrl}
                flowSpeed={2}
                fps={30}
                playing={status === PlayerStatus.PLAYING && isVisible}
                renderScale={0.5}
            />
        </div>
    );
});

AmllBackground.displayName = 'AmllBackground';
