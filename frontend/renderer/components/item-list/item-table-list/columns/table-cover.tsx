import type { ItemTableListInnerColumn } from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import type { ItemListItem } from '/@/renderer/components/item-list/types';

import clsx from 'clsx';
import { useState } from 'react';

import imageStyles from './image-column.module.css';
import titleStyles from './title-combined-column.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { useLibraryCover } from '/@/renderer/components/item-image/use-entity-cover';
import { PlayButton } from '/@/renderer/features/shared/components/play-button';
import {
    LONG_PRESS_PLAY_BEHAVIOR,
    PlayTooltip,
} from '/@/renderer/features/shared/components/play-button-group';
import { usePlayButtonBehavior } from '/@/renderer/store';
import { LibraryItem } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

interface CoverProps {
    cell: ItemTableListInnerColumn;
    item: NonNullable<ItemListItem>;
    variant: 'image' | 'song' | 'title';
}

export function TableCover(props: CoverProps) {
    const { cell, item, variant } = props;
    const [hovered, setHovered] = useState(false);
    const cover = useLibraryCover(item, item._itemType ?? cell.itemType);
    const standalone = variant === 'image';
    const styles = standalone ? imageStyles : titleStyles;
    const compact = standalone && cell.size === 'compact';
    return (
        <div
            className={clsx(styles.imageContainer, compact && imageStyles.compactImageContainer)}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
        >
            <ItemImage
                {...cover}
                blurHash={'blurHash' in item ? item.blurHash : undefined}
                containerClassName={
                    standalone
                        ? clsx({
                              [imageStyles.compactImageContainer]: compact,
                              [imageStyles.imageContainerWithAspectRatio]:
                                  cell.size === 'default' || cell.size === 'large',
                          })
                        : undefined
                }
                dominantColor={
                    !standalone && 'dominantColor' in item ? item.dominantColor : undefined
                }
                enableDebounce={variant === 'song' ? undefined : true}
                enableViewport={false}
                explicitStatus={'explicitStatus' in item ? item.explicitStatus : undefined}
                itemType={item._itemType}
                serverId={variant === 'song' ? item._serverId : undefined}
                thumbHash={'thumbHash' in item ? item.thumbHash : undefined}
                type="table"
            />
            {hovered && <PlayOverlay {...props} />}
        </div>
    );
}

function playCover(
    { cell, item }: CoverProps,
    playType: Play,
    event: React.MouseEvent<HTMLButtonElement>,
) {
    const { controls, enableHeader, internalState, itemType, rowIndex } = cell;
    const isSong =
        itemType === LibraryItem.SONG ||
        itemType === LibraryItem.PLAYLIST_SONG ||
        item._itemType === LibraryItem.SONG;
    if (isSong && controls?.onDoubleClick) {
        controls.onDoubleClick({
            event: null,
            index: enableHeader ? rowIndex - 1 : rowIndex,
            internalState,
            item,
            itemType,
            meta: { playType, singleSongOnly: true },
        });
    } else {
        controls?.onPlay?.({ event, item, itemType, playType });
    }
}

function PlayOverlay(props: CoverProps) {
    const play = usePlayButtonBehavior();
    const styles = props.variant === 'image' ? imageStyles : titleStyles;
    return (
        <div
            className={clsx(
                styles.playButtonOverlay,
                props.cell.size === 'compact' && styles.compactPlayButtonOverlay,
            )}
        >
            <PlayTooltip disabled={props.cell.itemType === LibraryItem.QUEUE_SONG} type={play}>
                <PlayButton
                    fill
                    onClick={(event) => playCover(props, play, event)}
                    onLongPress={(event) => playCover(props, LONG_PRESS_PLAY_BEHAVIOR[play], event)}
                />
            </PlayTooltip>
        </div>
    );
}
