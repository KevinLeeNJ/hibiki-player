import { ItemDetailListCellProps } from './types';

import {
    isOnlineRowItem,
    RowFavoriteButton,
} from '/@/renderer/components/item-list/shared/row-action-controls';
import { LibraryItem } from '/@/shared/types/domain-types';

export const FavoriteColumn = ({
    controls,
    internalState,
    isMutatingFavorite,
    onFavoriteClick,
    song,
}: ItemDetailListCellProps) => {
    if (isOnlineRowItem(song)) {
        return null;
    }

    return (
        <RowFavoriteButton
            controls={controls}
            iconSize="xs"
            internalState={internalState}
            isFavorite={song.userFavorite ?? false}
            isMutatingOverride={isMutatingFavorite}
            item={song}
            itemType={LibraryItem.SONG}
            onFallbackClick={onFavoriteClick ? () => onFavoriteClick(song) : undefined}
        />
    );
};
