import type { MouseEvent } from 'react';

import { ItemListStateActions } from '/@/renderer/components/item-list/helpers/item-list-state';
import { ItemControls, ItemListItem } from '/@/renderer/components/item-list/types';
import { isOnlineEntityId } from '/@/renderer/features/artists/api/merge-streaming';
import { useIsMutatingCreateFavorite } from '/@/renderer/features/shared/mutations/create-favorite-mutation';
import { useIsMutatingDeleteFavorite } from '/@/renderer/features/shared/mutations/delete-favorite-mutation';
import { useIsMutatingRating } from '/@/renderer/features/shared/mutations/set-rating-mutation';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Rating } from '/@/shared/components/rating/rating';
import { LibraryItem } from '/@/shared/types/domain-types';

const stopPointerEvent = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    event.preventDefault();
};

export const isOnlineRowItem = (item: unknown): boolean => {
    if (!item || typeof item !== 'object') {
        return false;
    }
    const candidate = item as { _serverId?: string; id?: string };
    return isOnlineEntityId(candidate.id) || Boolean(candidate._serverId?.startsWith('online:'));
};

export const resolveRowIndex = (
    internalState: ItemListStateActions | null | undefined,
    item: ItemListItem | undefined,
): number => {
    if (!internalState || !item) {
        return -1;
    }
    const rowId = internalState.extractRowId(item);
    return rowId ? internalState.findItemIndex(rowId) : -1;
};

export const RowActionsButton = ({
    className,
    controls,
    iconSize,
    internalState,
    item,
    itemType,
}: {
    className?: string;
    controls?: Partial<ItemControls>;
    iconSize: 'md' | 'xs';
    internalState?: ItemListStateActions | null;
    item?: ItemListItem;
    itemType: LibraryItem;
}) => (
    <ActionIcon
        className={className}
        icon="ellipsisHorizontal"
        iconProps={{
            color: 'muted',
            size: iconSize,
        }}
        onClick={(event) => {
            stopPointerEvent(event);
            if (!item) {
                return;
            }
            controls?.onMore?.({
                event,
                index: resolveRowIndex(internalState, item),
                internalState: internalState ?? undefined,
                item,
                itemType,
            });
        }}
        onDoubleClick={stopPointerEvent}
        size="xs"
        variant="subtle"
    />
);

export const RowFavoriteButton = ({
    className,
    controls,
    iconSize,
    internalState,
    isFavorite,
    isMutatingOverride,
    item,
    itemType,
    onFallbackClick,
}: {
    className?: string;
    controls?: Partial<ItemControls>;
    iconSize: 'md' | 'xs';
    internalState?: ItemListStateActions | null;
    isFavorite: boolean;
    isMutatingOverride?: boolean;
    item: ItemListItem;
    itemType: LibraryItem;
    onFallbackClick?: () => void;
}) => {
    const isMutatingCreateFavorite = useIsMutatingCreateFavorite();
    const isMutatingDeleteFavorite = useIsMutatingDeleteFavorite();
    const isMutating = isMutatingOverride ?? (isMutatingCreateFavorite || isMutatingDeleteFavorite);

    return (
        <ActionIcon
            className={className}
            disabled={isMutating}
            icon="favorite"
            iconProps={{
                color: isFavorite ? 'primary' : 'muted',
                fill: isFavorite ? 'primary' : undefined,
                size: iconSize,
            }}
            onClick={(event) => {
                stopPointerEvent(event);
                if (controls?.onFavorite) {
                    controls.onFavorite({
                        event,
                        favorite: !isFavorite,
                        index: resolveRowIndex(internalState, item),
                        internalState: internalState ?? undefined,
                        item,
                        itemType,
                    });
                } else {
                    onFallbackClick?.();
                }
            }}
            onDoubleClick={stopPointerEvent}
            size="xs"
            variant="subtle"
        />
    );
};

export const RowRatingControl = ({
    className,
    controls,
    internalState,
    item,
    itemType,
    value,
}: {
    className?: string;
    controls?: Partial<ItemControls>;
    internalState?: ItemListStateActions | null;
    item: ItemListItem;
    itemType: LibraryItem;
    value: number;
}) => {
    const isMutatingRating = useIsMutatingRating();

    return (
        <Rating
            className={className}
            onChange={(rating) => {
                controls?.onRating?.({
                    event: null,
                    index: resolveRowIndex(internalState, item),
                    internalState: internalState ?? undefined,
                    item,
                    itemType,
                    rating,
                });
            }}
            readOnly={isMutatingRating}
            size="xs"
            value={value}
        />
    );
};
