import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './context-menu-preview.module.css';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { useEnrichedEntityImage } from '/@/renderer/features/metadata-enrichment/use-metadata-enrichment';
import { useImagePlaceholderPriority } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { Text } from '/@/shared/components/text/text';
import { useImageHashUrl } from '/@/shared/hooks/use-image-hash-url';
import { LibraryItem } from '/@/shared/types/domain-types';

interface ContextMenuPreviewItem {
    _serverId?: string;
    albumArtistName?: null | string;
    artistName?: null | string;
    blurHash?: null | string;
    dominantColor?: null | string;
    duration?: null | number;
    imageId?: null | string;
    imageUrl?: null | string;
    thumbHash?: null | string;
    uploadedImage?: boolean;
}

interface ContextMenuPreviewProps {
    items: unknown[];
    itemType?: LibraryItem;
}

const getItemName = (item: unknown): string => {
    if (item && typeof item === 'object') {
        if ('name' in item && typeof item.name === 'string') {
            return item.name;
        }
        if ('title' in item && typeof item.title === 'string') {
            return item.title;
        }
    }
    return 'Item';
};

export const ContextMenuPreview = ({ items, itemType }: ContextMenuPreviewProps) => {
    const { t } = useTranslation();
    const itemCount = items.length;
    const firstItem = items[0];
    const item = firstItem as ContextMenuPreviewItem | undefined;
    const itemName = firstItem ? getItemName(firstItem) : 'Item';
    const isMultiple = itemCount > 1;
    const resolvedItemType = itemType || LibraryItem.SONG;
    const rawImageId = item?.imageId ?? undefined;
    const rawImageUrl = item?.imageUrl ?? undefined;
    const hasPrimaryImage = Boolean(rawImageId || rawImageUrl);
    const itemKey = `${resolvedItemType}:${itemName}:${rawImageId ?? ''}:${rawImageUrl ?? ''}`;

    const [failedState, setFailedState] = useState<{
        enriched: boolean;
        key: string;
        primary: boolean;
    }>({ enriched: false, key: itemKey, primary: false });
    const enrichedFailed = failedState.key === itemKey && failedState.enriched;
    const primaryFailed = failedState.key === itemKey && failedState.primary;

    const { enrichedImageUrl, isExternalFirst, shouldDeferPrimary } = useEnrichedEntityImage({
        artistName: item?.albumArtistName ?? item?.artistName ?? undefined,
        durationMs: resolvedItemType === LibraryItem.SONG ? item?.duration : undefined,
        enabled: itemCount > 0 && Boolean(firstItem),
        hasPrimaryError: primaryFailed,
        hasPrimaryImage,
        itemType: resolvedItemType,
        name: firstItem ? itemName : undefined,
        priority: 'high',
        uploadedImage: Boolean(item?.uploadedImage),
    });

    const useEnriched =
        Boolean(enrichedImageUrl && !enrichedFailed) &&
        (isExternalFirst || !hasPrimaryImage || primaryFailed);
    const deferPrimary = shouldDeferPrimary && !enrichedFailed && !useEnriched;

    const imageUrl = useItemImageUrl({
        id: useEnriched || deferPrimary ? undefined : rawImageId,
        imageUrl: useEnriched ? enrichedImageUrl : deferPrimary ? undefined : rawImageUrl,
        itemType: resolvedItemType,
        serverId: item?._serverId,
        type: 'table',
    });

    const imagePlaceholderPriority = useImagePlaceholderPriority();
    const hashUrl = useImageHashUrl(
        item?.thumbHash,
        item?.blurHash,
        item?.dominantColor,
        imagePlaceholderPriority,
    );

    if (itemCount === 0) {
        return null;
    }

    const showImage = Boolean(imageUrl) && !deferPrimary;

    return (
        <div className={styles.container}>
            <div className={styles.divider} />
            <div className={styles.preview}>
                <div className={styles.content}>
                    {showImage || hashUrl ? (
                        <div
                            className={styles.imageContainer}
                            style={
                                hashUrl
                                    ? {
                                          backgroundImage: `url(${hashUrl})`,
                                          backgroundPosition: 'center',
                                          backgroundSize: 'cover',
                                      }
                                    : undefined
                            }
                        >
                            {showImage ? (
                                <img
                                    alt={itemName}
                                    className={styles.image}
                                    onError={() => {
                                        if (useEnriched) {
                                            setFailedState({
                                                enriched: true,
                                                key: itemKey,
                                                primary: primaryFailed,
                                            });
                                        } else if (!primaryFailed && hasPrimaryImage) {
                                            setFailedState({
                                                enriched: enrichedFailed,
                                                key: itemKey,
                                                primary: true,
                                            });
                                        }
                                    }}
                                    src={imageUrl}
                                />
                            ) : null}
                            <div className={styles.imageOverlay} />
                        </div>
                    ) : (
                        <div className={styles.iconContainer}>
                            {itemType === LibraryItem.ALBUM && <Icon icon="album" size="md" />}
                            {itemType === LibraryItem.SONG && <Icon icon="itemSong" size="md" />}
                            {itemType === LibraryItem.ALBUM_ARTIST && (
                                <Icon icon="artist" size="md" />
                            )}
                            {itemType === LibraryItem.ARTIST && <Icon icon="artist" size="md" />}
                            {itemType === LibraryItem.PLAYLIST && (
                                <Icon icon="playlist" size="md" />
                            )}
                            {itemType === LibraryItem.GENRE && <Icon icon="genre" size="md" />}
                            {itemType === LibraryItem.FOLDER && <Icon icon="folder" size="md" />}
                            {!itemType && <Icon icon="library" size="md" />}
                        </div>
                    )}
                    <div className={styles.textContainer}>
                        <Text className={styles.name} isNoSelect>
                            {itemName}
                        </Text>
                        {isMultiple && (
                            <Text className={styles.count} isNoSelect>
                                +{t('common.itemsMore', { count: itemCount - 1 })}
                            </Text>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};

ContextMenuPreview.displayName = 'ContextMenuPreview';
