import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './drag-preview.module.css';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { useEnrichedEntityImage } from '/@/renderer/features/metadata-enrichment/use-metadata-enrichment';
import { useImagePlaceholderPriority } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { useImageHashUrl } from '/@/shared/hooks/use-image-hash-url';
import { LibraryItem } from '/@/shared/types/domain-types';
import { DragData, DragTarget } from '/@/shared/types/drag-and-drop';

interface DragPreviewItem {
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

interface DragPreviewProps {
    data: DragData;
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

export const DragPreview = memo(({ data }: DragPreviewProps) => {
    const items = data.item || [];
    const { t } = useTranslation();
    const itemCount = items.length;
    const firstItem = items[0];
    const item = firstItem as DragPreviewItem | undefined;
    const folderName = data.type === DragTarget.SIDEBAR_PLAYLIST_FOLDER ? data.id[0] : undefined;
    const itemName = folderName || (firstItem ? getItemName(firstItem) : 'Item');
    const resolvedItemType = data.itemType || LibraryItem.SONG;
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
        enabled: Boolean(firstItem) && data.type !== DragTarget.SIDEBAR_PLAYLIST_FOLDER,
        hasPrimaryError: primaryFailed,
        hasPrimaryImage,
        itemType: resolvedItemType,
        name: firstItem ? itemName : undefined,
        priority: 'normal',
        uploadedImage: Boolean(item?.uploadedImage),
    });

    const useEnriched =
        Boolean(enrichedImageUrl && !enrichedFailed) &&
        (isExternalFirst || !hasPrimaryImage || primaryFailed);
    const deferPrimary = shouldDeferPrimary && !enrichedFailed && !useEnriched;

    const itemImage = useItemImageUrl({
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

    const isMultiple = itemCount > 1;
    const showImage = Boolean(itemImage) && !deferPrimary;

    return (
        <div className={styles.container}>
            <div className={styles.preview}>
                <div className={styles.content}>
                    {showImage || hashUrl ? (
                        <div
                            className={styles['image-container']}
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
                                    src={itemImage}
                                />
                            ) : null}
                            <div className={styles['image-overlay']} />
                        </div>
                    ) : (
                        <div className={styles['icon-container']}>
                            {data.type === DragTarget.SIDEBAR_PLAYLIST_FOLDER && (
                                <Icon icon="folder" size="xl" />
                            )}
                            {data.itemType === LibraryItem.ALBUM && <Icon icon="album" size="xl" />}
                            {data.itemType === LibraryItem.SONG && (
                                <Icon icon="itemSong" size="xl" />
                            )}
                            {(data.itemType === LibraryItem.ARTIST ||
                                data.itemType === LibraryItem.ALBUM_ARTIST) && (
                                <Icon icon="artist" size="xl" />
                            )}
                            {data.itemType === LibraryItem.PLAYLIST && (
                                <Icon icon="playlist" size="xl" />
                            )}
                            {data.itemType === LibraryItem.GENRE && <Icon icon="genre" size="xl" />}
                            {!data.itemType && <Icon icon="library" size="xl" />}
                        </div>
                    )}
                    <div className={styles['text-container']}>
                        <span className={styles.name}>{itemName}</span>
                        {isMultiple && (
                            <span className={styles.count}>
                                +{t('common.itemsMore', { count: itemCount - 1 })}
                            </span>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
});

DragPreview.displayName = 'DragPreview';
