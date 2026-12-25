import { ItemDetailListCellProps } from './types';

import {
    isOnlineRowItem,
    RowRatingControl,
} from '/@/renderer/components/item-list/shared/row-action-controls';
import { LibraryItem } from '/@/shared/types/domain-types';

export const RatingColumn = ({ controls, internalState, song }: ItemDetailListCellProps) => {
    if (isOnlineRowItem(song)) {
        return null;
    }

    return (
        <RowRatingControl
            controls={controls}
            internalState={internalState}
            item={song}
            itemType={LibraryItem.SONG}
            value={song.userRating ?? 0}
        />
    );
};
