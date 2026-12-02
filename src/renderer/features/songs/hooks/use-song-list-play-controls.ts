import { useMemo } from 'react';

import { playSongFromDefaultListControl } from '/@/renderer/components/item-list/helpers/play-row-from-list';
import { ItemControls } from '/@/renderer/components/item-list/types';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { Song, SongListQuery } from '/@/shared/types/domain-types';

export const useSongListPlayControls = ({
    query,
    serverId,
    totalItemCount,
}: {
    query: Omit<SongListQuery, 'limit' | 'startIndex'> | SongListQuery;
    serverId: string;
    totalItemCount?: number;
}): Partial<ItemControls> => {
    const player = usePlayer();

    return useMemo(
        () => ({
            onDoubleClick: ({ internalState, item, meta }) => {
                if (!item || !internalState) {
                    return;
                }

                internalState.setSelected([item]);
                playSongFromDefaultListControl({
                    internalState,
                    item: item as Song,
                    listQuery: query as unknown as Record<string, unknown>,
                    meta,
                    player,
                    serverId,
                    totalItemCount,
                });
            },
        }),
        [player, query, serverId, totalItemCount],
    );
};
