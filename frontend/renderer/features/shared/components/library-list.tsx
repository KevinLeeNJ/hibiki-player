import { useItemListInfiniteLoader } from '/@/renderer/components/item-list/helpers/item-list-infinite-loader';
import { useItemListPaginatedLoader } from '/@/renderer/components/item-list/helpers/item-list-paginated-loader';
import { useGridRows } from '/@/renderer/components/item-list/helpers/use-grid-rows';
import { useItemListColumnReorder } from '/@/renderer/components/item-list/helpers/use-item-list-column-reorder';
import { useItemListColumnResize } from '/@/renderer/components/item-list/helpers/use-item-list-column-resize';
import { useItemListScrollPersist } from '/@/renderer/components/item-list/helpers/use-item-list-scroll-persist';
import { ItemDetailList } from '/@/renderer/components/item-list/item-detail-list/item-detail-list';
import { ItemGridList } from '/@/renderer/components/item-list/item-grid-list/item-grid-list';
import { ItemListWithPagination } from '/@/renderer/components/item-list/item-list-pagination/item-list-pagination';
import { useItemListPagination } from '/@/renderer/components/item-list/item-list-pagination/use-item-list-pagination';
import { ItemTableList } from '/@/renderer/components/item-list/item-table-list/item-table-list';
import { ItemTableListColumn } from '/@/renderer/components/item-list/item-table-list/item-table-list-column';
import { ItemControls } from '/@/renderer/components/item-list/types';
import { useBatchSongGenreEnrichment } from '/@/renderer/features/metadata-enrichment/use-metadata-enrichment';
import { useSongListPlayControls } from '/@/renderer/features/songs/hooks/use-song-list-play-controls';
import { ItemListSettings, useGeneralSettings, usePlayerSong } from '/@/renderer/store';
import { LibraryItem, Song, SongListQuery } from '/@/shared/types/domain-types';
import { ItemListKey, ListDisplayType, ListPaginationType } from '/@/shared/types/types';

type InfiniteItems = Pick<
    ReturnType<typeof useItemListInfiniteLoader>,
    'getItem' | 'getItemIndex' | 'getLoadedItems' | 'itemCount' | 'onRangeChanged'
>;
type ListProps = {
    enableSongGenreEnrichment?: boolean;
    listKey: ItemListKey;
    loader: Loader;
    settings: ItemListSettings;
    songQuery?: Omit<SongListQuery, 'limit' | 'startIndex'>;
};

type Loader = Parameters<typeof useItemListInfiniteLoader>[0];

type ViewProps = ListProps & {
    activeRowId?: string;
    currentPage?: number;
    data: unknown[];
    dataVersion?: number;
    infinite?: InfiniteItems;
    overrideControls?: Partial<ItemControls>;
    totalItemCount: number;
};

export default function LibraryList(props: ListProps) {
    const { display, pagination } = props.settings;
    if (display === ListDisplayType.DETAIL && props.listKey !== ItemListKey.ALBUM) return null;
    if (pagination === ListPaginationType.INFINITE)
        return <InfiniteList key={display} {...props} />;
    if (pagination === ListPaginationType.PAGINATED)
        return <PaginatedList key={display} {...props} />;
    return null;
}

function DetailView({ currentPage, data, infinite, listKey, settings }: ViewProps) {
    const columns = useColumns(listKey, 'detail');
    const source = infinite
        ? {
              data,
              getItem: infinite.getItem,
              itemCount: infinite.itemCount,
              onRangeChanged: infinite.onRangeChanged,
          }
        : { currentPage, items: data };
    return (
        <ItemDetailList
            {...columns}
            {...source}
            enableHeader={settings.detail?.enableHeader ?? true}
        />
    );
}

function GridView({
    currentPage,
    data,
    dataVersion,
    infinite,
    listKey,
    loader: { itemType },
    overrideControls,
    settings: { grid },
}: ViewProps) {
    const rows = useGridRows(itemType, listKey, grid.size);
    const { enableGridMultiSelect } = useGeneralSettings();
    const scroll = useScrollProps(itemType !== LibraryItem.SONG || currentPage === undefined);
    return (
        <ItemGridList
            {...infinite}
            {...scroll}
            currentPage={currentPage}
            data={data}
            dataVersion={dataVersion}
            enableExpansion={itemType === LibraryItem.ALBUM}
            enableMultiSelect={enableGridMultiSelect}
            gap={grid.itemGap}
            itemsPerRow={grid.itemsPerRowEnabled ? grid.itemsPerRow : undefined}
            itemType={itemType}
            overrideControls={overrideControls}
            rows={rows}
            size={grid.size}
        />
    );
}

function InfiniteList(props: ListProps) {
    const {
        dataVersion,
        getItem,
        getItemIndex,
        getLoadedItems,
        itemCount,
        loadedItems,
        onRangeChanged,
    } = useItemListInfiniteLoader(props.loader);
    return (
        <ListView
            {...props}
            data={loadedItems}
            dataVersion={dataVersion}
            infinite={{ getItem, getItemIndex, getLoadedItems, itemCount, onRangeChanged }}
            totalItemCount={itemCount}
        />
    );
}

function Layout(props: ViewProps) {
    switch (props.settings.display) {
        case ListDisplayType.DETAIL:
            return <DetailView {...props} />;
        case ListDisplayType.GRID:
            return <GridView {...props} />;
        case ListDisplayType.TABLE:
            return <TableView {...props} />;
        default:
            return null;
    }
}

function ListView(props: ViewProps) {
    useBatchSongGenreEnrichment(
        (props.data as Song[]) ?? [],
        props.enableSongGenreEnrichment ?? props.loader.itemType === LibraryItem.SONG,
    );
    if (props.songQuery) return <SongView {...props} query={props.songQuery} />;
    return <Layout {...props} />;
}

function PaginatedList(props: ListProps) {
    const { currentPage, onChange } = useItemListPagination();
    const { data, pageCount, totalItemCount } = useItemListPaginatedLoader({
        ...props.loader,
        currentPage,
    });
    return (
        <ItemListWithPagination
            currentPage={currentPage}
            itemsPerPage={props.loader.itemsPerPage}
            onChange={onChange}
            pageCount={pageCount}
            totalItemCount={totalItemCount}
        >
            <ListView
                {...props}
                currentPage={currentPage}
                data={data}
                totalItemCount={totalItemCount}
            />
        </ItemListWithPagination>
    );
}

function SongView({ query, ...props }: ViewProps & { query: NonNullable<ListProps['songQuery']> }) {
    const currentSong = usePlayerSong();
    const controls = useSongListPlayControls({
        query,
        serverId: props.loader.serverId,
        totalItemCount: props.totalItemCount,
    });
    return <Layout {...props} activeRowId={currentSong?.id} overrideControls={controls} />;
}

function TableView({
    activeRowId,
    currentPage,
    data,
    infinite,
    listKey,
    loader,
    overrideControls,
    settings,
}: ViewProps) {
    const columns = useColumns(listKey);
    const scroll = useScrollProps();
    return (
        <ItemTableList
            {...settings.table}
            {...columns}
            {...infinite}
            {...scroll}
            activeRowId={activeRowId}
            CellComponent={ItemTableListColumn}
            data={data}
            enableExpansion={loader.itemType === LibraryItem.ALBUM}
            enableSelection
            itemType={loader.itemType}
            overrideControls={overrideControls}
            startRowIndex={
                currentPage === undefined ? undefined : currentPage * loader.itemsPerPage
            }
        />
    );
}

function useColumns(itemListKey: ItemListKey, tableKey: 'detail' | 'main' = 'main') {
    const { handleColumnReordered } = useItemListColumnReorder({ itemListKey, tableKey });
    const { handleColumnResized } = useItemListColumnResize({ itemListKey, tableKey });
    return { onColumnReordered: handleColumnReordered, onColumnResized: handleColumnResized };
}

function useScrollProps(enabled = true) {
    const { handleOnScrollEnd, scrollOffset } = useItemListScrollPersist({ enabled });
    return enabled
        ? {
              initialTop: { to: scrollOffset ?? 0, type: 'offset' as const },
              onScrollEnd: handleOnScrollEnd,
          }
        : {};
}
