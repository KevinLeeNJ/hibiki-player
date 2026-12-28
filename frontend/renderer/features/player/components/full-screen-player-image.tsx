import clsx from 'clsx';
import { AnimatePresence, HTMLMotionProps, motion } from 'motion/react';
import { useLayoutEffect, useRef, useState } from 'react';

import styles from './full-screen-player-image.module.css';
import { imageVariants, useAlbumArtFrame } from './use-album-art-frame';

import { useItemImageRequest, useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { useLibraryCover } from '/@/renderer/components/item-image/use-entity-cover';
import { SharedFullscreenPlayerMetadata } from '/@/renderer/features/player/components/shared-full-screen-player-metadata';
import {
    useFullScreenPlayerStore,
    useGeneralSettings,
    useNativeAspectRatio,
    usePlayerData,
    usePlayerSong,
} from '/@/renderer/store';
import { Center } from '/@/shared/components/center/center';
import { Flex } from '/@/shared/components/flex/flex';
import { Icon } from '/@/shared/components/icon/icon';
import {
    getBestLoadedFallbackUrl,
    recordLoadedImage,
} from '/@/shared/components/image/image-cache-registry';
import { ExplicitStatus, LibraryItem } from '/@/shared/types/domain-types';

const MotionImage = motion.img;

const ImageWithPlaceholder = ({
    className,
    explicit,
    placeholderIcon = 'itemAlbum',
    placeholderSrc,
    ...props
}: HTMLMotionProps<'img'> & {
    explicit?: boolean;
    placeholder?: string;
    placeholderIcon?: 'itemAlbum';
    placeholderSrc?: string;
}) => {
    const nativeAspectRatio = useNativeAspectRatio();
    const useImageAspectRatio = useFullScreenPlayerStore((state) => state.useImageAspectRatio);

    if (!props.src) {
        return (
            <Center
                style={{
                    background: 'var(--lg-surface-hover, var(--theme-colors-surface))',
                    border: '1px solid var(--lg-border-hairline, var(--theme-colors-border))',
                    borderRadius: 'var(--lg-radius-lg, 16px)',
                    height: '100%',
                    width: '100%',
                }}
            >
                <Icon color="muted" icon={placeholderIcon} size="25%" />
            </Center>
        );
    }

    return (
        <MotionImage
            className={clsx(styles.image, className, {
                [styles.censored]: explicit,
            })}
            decoding="async"
            fetchPriority="high"
            loading="eager"
            style={{
                backgroundImage: placeholderSrc ? `url(${placeholderSrc})` : undefined,
                backgroundPosition: placeholderSrc ? 'center' : undefined,
                backgroundRepeat: placeholderSrc ? 'no-repeat' : undefined,
                backgroundSize: placeholderSrc ? 'cover' : undefined,
                objectFit: nativeAspectRatio || useImageAspectRatio ? 'contain' : 'cover',
                width: nativeAspectRatio || useImageAspectRatio ? 'auto' : '100%',
            }}
            {...props}
        />
    );
};

export const FullScreenPlayerImage = ({ isVisible = true }: { isVisible?: boolean }) => {
    const mainImageRef = useRef<HTMLImageElement | null>(null);
    const [imageContainerWidth, setImageContainerWidth] = useState<null | number>(null);

    const currentSong = usePlayerSong();
    const { nextSong } = usePlayerData();
    const { blurExplicitImages } = useGeneralSettings();
    const coverArtSize = useFullScreenPlayerStore((state) => state.coverArtSize);
    const titleDisplayType = useFullScreenPlayerStore((state) => state.titleDisplayType);
    const titleLineCount = useFullScreenPlayerStore((state) => state.titleLineCount);

    const currentCover = useLibraryCover(
        isVisible ? (currentSong ?? undefined) : undefined,
        LibraryItem.SONG,
        isVisible && Boolean(currentSong?.id),
        'high',
    );

    const currentImageRequest = useItemImageRequest({
        id: isVisible ? currentCover.id || undefined : undefined,
        imageUrl: isVisible ? currentCover.src || undefined : undefined,
        itemType: LibraryItem.SONG,
        priority: 'high',
        serverId: isVisible ? currentSong?._serverId : undefined,
        type: 'fullScreenPlayer',
    });
    const currentImageUrl = currentImageRequest?.url;

    const currentPlaceholderUrl = getBestLoadedFallbackUrl(
        currentImageRequest?.assetKey,
        currentImageRequest?.size,
    );

    // Warm the next cover independently of the visible frame.
    useItemImageUrl({
        id: isVisible ? nextSong?.imageId || undefined : undefined,
        imageUrl: isVisible
            ? nextSong?.imageId
                ? undefined
                : nextSong?.imageUrl || undefined
            : undefined,
        itemType: LibraryItem.SONG,
        priority: 'low',
        serverId: isVisible ? nextSong?._serverId : undefined,
        type: 'fullScreenPlayer',
    });

    const frame = useAlbumArtFrame(
        currentSong?._uniqueId,
        currentImageUrl,
        currentSong?.explicitStatus === ExplicitStatus.EXPLICIT,
    );

    useLayoutEffect(() => {
        const updateImageContainerWidth = () => {
            if (mainImageRef.current) {
                const width = mainImageRef.current.getBoundingClientRect().width;
                setImageContainerWidth((prev) => (prev === width ? prev : width));
            }
        };

        updateImageContainerWidth();
        window.addEventListener('resize', updateImageContainerWidth);

        return () => window.removeEventListener('resize', updateImageContainerWidth);
    }, [titleDisplayType, titleLineCount, coverArtSize]);

    return (
        <Flex
            align="center"
            className="full-screen-player-image-container"
            direction="column"
            gap="2rem"
            h="100%"
            justify="center"
            p="1rem"
            w="100%"
        >
            <div
                className={styles.imageContainer}
                ref={mainImageRef}
                style={{
                    maxHeight: `${coverArtSize}%`,
                }}
            >
                <AnimatePresence initial={false} mode="sync">
                    <ImageWithPlaceholder
                        animate="open"
                        className="full-screen-player-image"

                        draggable={false}
                        exit="closed"
                        explicit={blurExplicitImages && frame.explicit}
                        initial="closed"
                        key={frame.key}
                        onError={currentCover.onError}
                        onLoad={() => {
                            if (currentImageRequest && frame.url === currentImageUrl) {
                                recordLoadedImage({
                                    assetKey: currentImageRequest.assetKey,
                                    cacheKey: currentImageRequest.cacheKey,
                                    size: currentImageRequest.size,
                                    url: currentImageRequest.url,
                                });
                            }
                        }}
                        placeholder="var(--theme-colors-foreground-muted)"
                        placeholderSrc={currentPlaceholderUrl}
                        src={frame.url || ''}
                        variants={imageVariants}
                    />
                </AnimatePresence>
            </div>
            <SharedFullscreenPlayerMetadata imageContainerWidth={imageContainerWidth} />
        </Flex>
    );
};
