import clsx from 'clsx';
import { AnimatePresence, HTMLMotionProps, motion } from 'motion/react';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import styles from './mobile-fullscreen-player.module.css';
import { imageVariants, useAlbumArtFrame } from './use-album-art-frame';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import {
    useFullScreenPlayerStore,
    useImageRes,
    usePlayerData,
    usePlayerSong,
} from '/@/renderer/store';
import { Center } from '/@/shared/components/center/center';
import { Icon } from '/@/shared/components/icon/icon';
import { PlaybackSelectors } from '/@/shared/constants/playback-selectors';
import { LibraryItem } from '/@/shared/types/domain-types';

const MotionImage = motion.img;

const ImageWithPlaceholder = ({
    className,
    useImageAspectRatio,
    ...props
}: HTMLMotionProps<'img'> & {
    placeholder?: string;
    useImageAspectRatio?: boolean;
}) => {
    if (!props.src) {
        return (
            <Center
                style={{
                    background: 'var(--theme-colors-surface)',
                    borderRadius: '12px',
                    height: '100%',
                    width: '100%',
                }}
            >
                <Icon color="muted" icon="itemAlbum" size="25%" />
            </Center>
        );
    }

    return (
        <MotionImage
            className={clsx(styles.albumImage, className)}
            style={{
                objectFit: useImageAspectRatio ? 'contain' : 'cover',
            }}
            {...props}
        />
    );
};

export const MobileFullscreenPlayerAlbumArt = () => {
    const mainImageRef = useRef<HTMLImageElement | null>(null);
    const [mainImageDimensions, setMainImageDimensions] = useState({ idealSize: 1000 });

    const { fullScreenPlayer: albumArtRes } = useImageRes();
    const useImageAspectRatio = useFullScreenPlayerStore((state) => state.useImageAspectRatio);
    const currentSong = usePlayerSong();
    const { nextSong } = usePlayerData();

    const currentImageUrl = useItemImageUrl({
        id: currentSong?.imageId || undefined,
        imageUrl: currentSong?.imageId ? undefined : currentSong?.imageUrl || undefined,
        itemType: LibraryItem.SONG,
        serverId: currentSong?._serverId,
        size: mainImageDimensions.idealSize,
        type: 'fullScreenPlayer',
    });

    // Warm the next cover independently of the visible frame.
    useItemImageUrl({
        id: nextSong?.imageId || undefined,
        imageUrl: nextSong?.imageId ? undefined : nextSong?.imageUrl || undefined,
        itemType: LibraryItem.SONG,
        serverId: nextSong?._serverId,
        size: mainImageDimensions.idealSize,
        type: 'fullScreenPlayer',
    });

    const frame = useAlbumArtFrame(currentSong?._uniqueId, currentImageUrl);

    const updateImageSize = useCallback(() => {
        if (mainImageRef.current) {
            const idealSize =
                albumArtRes ||
                Math.ceil((mainImageRef.current as HTMLDivElement).offsetHeight / 100) * 100;

            setMainImageDimensions({ idealSize });
        }
    }, [albumArtRes]);

    useLayoutEffect(() => {
        updateImageSize();
    }, [updateImageSize]);

    return (
        <div className={styles.imageContainer} ref={mainImageRef}>
            <div
                className={clsx(styles.image, {
                    [styles.imageNativeAspectRatio]: useImageAspectRatio,
                })}
            >
                <AnimatePresence initial={false} mode="sync">
                    <ImageWithPlaceholder
                        animate="open"
                        className={PlaybackSelectors.playerCoverArt}

                        draggable={false}
                        exit="closed"
                        initial="closed"
                        key={frame.key}
                        loading="eager"
                        placeholder="var(--theme-colors-foreground-muted)"
                        src={frame.url || ''}
                        useImageAspectRatio={useImageAspectRatio}
                        variants={imageVariants}
                    />
                </AnimatePresence>
            </div>
        </div>
    );
};
