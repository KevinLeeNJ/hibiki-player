import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './drag-preview.module.css';

import { usePreviewCover } from '/@/renderer/components/item-image/use-preview-cover';
import { Icon } from '/@/shared/components/icon/icon';
import { LibraryItem } from '/@/shared/types/domain-types';
import { DragData, DragTarget } from '/@/shared/types/drag-and-drop';

interface DragPreviewProps {
    data: DragData;
}

export const DragPreview = memo(({ data }: DragPreviewProps) => {
    const items = data.item || [];
    const { t } = useTranslation();
    const itemCount = items.length;
    const folder = data.type === DragTarget.SIDEBAR_PLAYLIST_FOLDER;
    const { hashUrl, itemName, onError, src } = usePreviewCover(
        items[0],
        data.itemType,
        'normal',
        folder ? data.id[0] : undefined,
        !folder,
    );
    const isMultiple = itemCount > 1;
    return (
        <div className={styles.container}>
            <div className={styles.preview}>
                <div className={styles.content}>
                    {src || hashUrl ? (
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
                            {src ? (
                                <img
                                    alt={itemName}
                                    className={styles.image}
                                    onError={onError}
                                    src={src}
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
