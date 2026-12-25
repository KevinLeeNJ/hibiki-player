import { useMemo } from 'react';

import { useLibraryListFilters } from '/@/renderer/features/shared/hooks/use-library-list-filters';
import { FILTER_KEYS } from '/@/renderer/features/shared/utils';
import { SongListSort } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

export const useSongListFilters = (listKey = ItemListKey.SONG) => {
    const { actions, query, setSearchTerm } = useLibraryListFilters<SongListSort>(
        listKey,
        SongListSort.NAME,
    );
    const clear = useMemo(() => actions.clear(FILTER_KEYS.SHARED.SEARCH_TERM), [actions]);
    return { ...actions.common, clear, query, setCustom: actions.setCustom, setSearchTerm };
};
