import { ReactNode, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { playSongFromItemListControl } from '/@/renderer/components/item-list/helpers/play-row-from-list';
import { useItemListColumnReorder } from '/@/renderer/components/item-list/helpers/use-item-list-column-reorder';
import { useItemListColumnResize } from '/@/renderer/components/item-list/helpers/use-item-list-column-resize';
import { ItemTableList } from '/@/renderer/components/item-list/item-table-list/item-table-list';
import { ItemTableListColumn } from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { ItemControls } from '/@/renderer/components/item-list/types';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { usePlayerSong, useSettingsStore } from '/@/renderer/store';
import { Center } from '/@/shared/components/center/center';
import { Text } from '/@/shared/components/text/text';
import { LibraryItem, Song } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

const ROW_HEIGHT = { compact: 40, default: 64, large: 88 };
const songList = { itemListKey: ItemListKey.SONG };

interface ArtistSongTableProps {
    children?: ReactNode;
    preview?: boolean;
    songs: Song[];
}

export function ArtistSongTable({ children, preview = false, songs }: ArtistSongTableProps) {
    const { t } = useTranslation();
    const table = useSettingsStore((state) => state.lists[ItemListKey.SONG]?.table);
    const current = usePlayerSong();
    const controls = useArtistSongControls();
    const { handleColumnReordered } = useItemListColumnReorder(songList);
    const { handleColumnResized } = useItemListColumnResize(songList);
    if (!table || (!preview && !table.columns.length)) return null;
    if (preview && !songs.length) {
        return (
            <Center py="xl" w="100%">
                <Text fw={500} isMuted isNoSelect size="sm">
                    {t('common.noResultsFromQuery')}
                </Text>
            </Center>
        );
    }
    const list = (
        <ItemTableList
            {...table}
            activeRowId={current?.id}
            CellComponent={ItemTableListColumn}
            data={songs}
            enableDrag
            enableDragScroll={!preview}
            enableExpansion={false}
            enableSelection
            enableSelectionDialog={false}
            itemType={LibraryItem.SONG}
            onColumnReordered={handleColumnReordered}
            onColumnResized={handleColumnResized}
            overrideControls={controls}
        />
    );
    if (!preview)
        return (
            <>
                {children}
                {list}
            </>
        );
    const header = table.enableHeader === false ? 0 : 40;
    const height = header + ROW_HEIGHT[table.size ?? 'default'] * Math.min(songs.length, 5);
    return <div style={{ height }}>{list}</div>;
}

function useArtistSongControls() {
    const player = usePlayer();
    return useMemo<Partial<ItemControls>>(
        () => ({
            onDoubleClick: ({ index, internalState, item, meta }) => {
                if (item)
                    playSongFromItemListControl({
                        index,
                        internalState,
                        item: item as Song,
                        meta,
                        player,
                    });
            },
        }),
        [player],
    );
}
