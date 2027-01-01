import type { CellComponentProps } from 'react-window';

import clsx from 'clsx';
import { JSXElementConstructor, memo, RefObject, useRef } from 'react';

import type { TableItemProps } from './item-table-list';

import { useStickyPosition } from './hooks/use-sticky-position';
import { useStickyTableGroupRows } from './hooks/use-sticky-table-group-rows';
import { useStickyTableHeader } from './hooks/use-sticky-table-header';
import styles from './item-table-list.module.css';

type DivRef = RefObject<HTMLDivElement | null>;
interface Props {
    CellComponent: JSXElementConstructor<CellComponentProps<TableItemProps>>;
    cells: TableItemProps;
    containerRef: DivRef;
    enableStickyGroupRows: boolean;
    enableStickyHeader: boolean;
    getData: () => unknown[];
    getRowHeightWrapper: (index: number) => number;
    headerHeight: number;
    pinnedLeftColumnRef: DivRef;
    pinnedRightColumnRef: DivRef;
    pinnedRowRef: DivRef;
    rowRef: DivRef;
}

type Widths = ReturnType<typeof widths>;

function StickyGroup({
    cells,
    getData,
    getRowHeightWrapper,
    groupIndex,
    width,
}: Pick<Props, 'cells' | 'getData' | 'getRowHeightWrapper'> & {
    groupIndex: number;
    width: Widths;
}) {
    const { enableHeader, groups, internalState } = cells;
    const group = groups?.[groupIndex];
    if (!group || !groups) return null;
    const startDataIndex = groups.slice(0, groupIndex).reduce((n, g) => n + g.itemCount, 0);
    const height = getRowHeightWrapper(Number(!!enableHeader) + startDataIndex + groupIndex);
    const content = group.render({
        data: getData().filter((item) => item !== null),
        groupIndex,
        index: 0,
        internalState,
        startDataIndex,
    });
    const pinned = (side: 'left' | 'right') => (
        <div className={styles.stickyGroupRowSection} style={{ width: width[side] }}>
            <div style={{ height, width: width[side] }}>{side === 'left' ? content : null}</div>
        </div>
    );
    return (
        <div className={styles.stickyGroupRowContent}>
            {!!cells.pinnedLeftColumnCount && pinned('left')}
            <div
                className={styles.stickyGroupRowSection}
                style={{
                    marginLeft: cells.pinnedLeftColumnCount ? 0 : '-2rem',
                    marginRight: '-2rem',
                    paddingLeft: cells.pinnedLeftColumnCount ? 0 : '2rem',
                    paddingRight: '2rem',
                    width: width.main,
                }}
            >
                <div
                    style={{
                        height,
                        marginLeft: width.left > 0 ? -width.left : 0,
                        width: width.total,
                    }}
                >
                    {content}
                </div>
            </div>
            {!!cells.pinnedRightColumnCount && pinned('right')}
        </div>
    );
}

function StickyHeader({
    CellComponent,
    cells,
    headerHeight,
    mainRef,
    width,
}: Pick<Props, 'CellComponent' | 'cells' | 'headerHeight'> & { mainRef: DivRef; width: Widths }) {
    const renderCells = (side: 'left' | 'right' | null) =>
        cells.columns.map((column, columnIndex) => {
            if (column.pinned !== side) return null;
            return (
                <CellComponent
                    ariaAttributes={{ 'aria-colindex': columnIndex + 1, role: 'gridcell' }}
                    columnIndex={columnIndex}
                    key={column.id}
                    rowIndex={0}
                    style={{
                        flexShrink: side ? undefined : 0,
                        height: headerHeight,
                        width: cells.calculatedColumnWidths?.[columnIndex],
                    }}
                    {...cells}
                />
            );
        });
    const pinned = (side: 'left' | 'right') => (
        <div
            className={clsx(
                styles.stickyHeaderSection,
                side === 'left' ? styles.stickyHeaderPinnedLeft : styles.stickyHeaderPinnedRight,
            )}
            style={{ flex: '0 1 auto', minWidth: width[side], overflow: 'visible' }}
        >
            {renderCells(side)}
        </div>
    );
    return (
        <div className={styles.stickyHeaderRow}>
            {!!cells.pinnedLeftColumnCount && pinned('left')}
            <div
                className={clsx(
                    styles.stickyHeaderSection,
                    styles.stickyHeaderMain,
                    styles.noScrollbar,
                )}
                ref={mainRef}
                style={{ flex: '1 1 auto', minWidth: 0, overflowX: 'auto', overflowY: 'hidden' }}
            >
                <div style={{ display: 'flex', minWidth: width.main }}>{renderCells(null)}</div>
            </div>
            {!!cells.pinnedRightColumnCount && pinned('right')}
        </div>
    );
}

function widths(cells: TableItemProps) {
    const {
        calculatedColumnWidths = [],
        pinnedLeftColumnWidths = [],
        pinnedRightColumnWidths = [],
    } = cells;
    const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
    return {
        left: sum(pinnedLeftColumnWidths),
        main: sum(
            calculatedColumnWidths.slice(
                pinnedLeftColumnWidths.length,
                calculatedColumnWidths.length - pinnedRightColumnWidths.length,
            ),
        ),
        right: sum(pinnedRightColumnWidths),
        total: sum(calculatedColumnWidths),
    };
}

export const ItemTableListStickyUI = memo(function ItemTableListStickyUI(props: Props) {
    const { cells, containerRef, headerHeight, rowRef } = props;
    const headerRef = useRef<HTMLDivElement>(null);
    const groupRef = useRef<HTMLDivElement>(null);
    const mainRef = useRef<HTMLDivElement>(null);
    const { isTableInView, shouldShowStickyHeader, stickyTop } = useStickyTableHeader({
        containerRef,
        enabled: !!cells.enableHeader && props.enableStickyHeader,
        headerRef: props.pinnedRowRef,
        mainGridRef: rowRef,
        pinnedLeftColumnRef: props.pinnedLeftColumnRef,
        pinnedRightColumnRef: props.pinnedRightColumnRef,
        stickyHeaderMainRef: mainRef,
    });
    const groupTop = shouldShowStickyHeader ? stickyTop + headerHeight + 1 : stickyTop;
    const groupIndex = useStickyTableGroupRows({
        containerRef,
        enabled: props.enableStickyGroupRows,
        getRowHeight: props.getRowHeightWrapper,
        groups: cells.groups,
        headerHeight,
        mainGridRef: rowRef,
        stickyTop: groupTop,
    });
    const showGroup = isTableInView && groupIndex !== null && !!cells.groups?.[groupIndex];
    useStickyPosition(
        containerRef,
        shouldShowStickyHeader ? headerRef : null,
        showGroup ? groupRef : null,
    );
    if (!shouldShowStickyHeader && !showGroup) return null;
    const width = widths(cells);
    return (
        <>
            {shouldShowStickyHeader && (
                <div className={styles.stickyHeader} ref={headerRef} style={{ top: stickyTop }}>
                    <StickyHeader
                        CellComponent={props.CellComponent}
                        cells={cells}
                        headerHeight={headerHeight}
                        mainRef={mainRef}
                        width={width}
                    />
                </div>
            )}
            {showGroup && (
                <div
                    className={clsx(styles.stickyGroupRow, styles.stickyGroupRowBand)}
                    ref={groupRef}
                    style={{ top: groupTop }}
                >
                    <StickyGroup
                        cells={cells}
                        getData={props.getData}
                        getRowHeightWrapper={props.getRowHeightWrapper}
                        groupIndex={groupIndex}
                        width={width}
                    />
                </div>
            )}
        </>
    );
});
