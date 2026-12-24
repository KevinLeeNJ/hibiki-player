import { ItemDetailListCellProps } from './types';

import { RowActionsButton } from '/@/renderer/components/item-list/shared/row-action-controls';
import { LibraryItem } from '/@/shared/types/domain-types';

export const ActionsColumn = ({ controls, internalState, song }: ItemDetailListCellProps) => (
    <RowActionsButton
        controls={controls}
        iconSize="xs"
        internalState={internalState}
        item={song}
        itemType={LibraryItem.SONG}
    />
);
