import { lazy, useMemo } from 'react';

import { ListFilters, ListFiltersTitle } from '/@/renderer/features/shared/components/list-filters';
import { ListWithSidebarContainer } from '/@/renderer/features/shared/components/list-with-sidebar-container';
import { SaveAsCollectionButton } from '/@/renderer/features/shared/components/save-as-collection-button';
import { ScrollArea } from '/@/shared/components/scroll-area/scroll-area';
import { Stack } from '/@/shared/components/stack/stack';
import { LibraryItem } from '/@/shared/types/domain-types';

export const LibraryList = lazy(() => import('./library-list'));

export function LibraryFilterSidebar({
    itemType,
}: {
    itemType: LibraryItem.ALBUM | LibraryItem.SONG;
}) {
    return (
        <ListWithSidebarContainer.SidebarPortal>
            <Stack h="100%" style={{ minHeight: 0 }}>
                <ListFiltersTitle itemType={itemType} />
                <ScrollArea style={{ flex: 1, minHeight: 0 }}>
                    <ListFilters itemType={itemType} />
                </ScrollArea>
                <Stack p="sm">
                    <SaveAsCollectionButton fullWidth itemType={itemType} />
                </Stack>
            </Stack>
        </ListWithSidebarContainer.SidebarPortal>
    );
}

export function useListQuery<Q extends { sortBy?: unknown; sortOrder?: unknown }>(
    query: Q,
    override?: Partial<Q>,
) {
    return useMemo(
        () =>
            override
                ? {
                      ...query,
                      ...override,
                      sortBy: override.sortBy || query.sortBy,
                      sortOrder: override.sortOrder || query.sortOrder,
                  }
                : query,
        [query, override],
    );
}
