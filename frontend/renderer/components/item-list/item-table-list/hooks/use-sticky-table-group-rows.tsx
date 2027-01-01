import { RefObject, useEffect, useState } from 'react';

type Group = { itemCount: number };

interface GroupProps {
    containerRef: RefObject<HTMLDivElement | null>;
    enabled: boolean;
    getRowHeight: (index: number) => number;
    groups?: Group[];
    headerHeight: number;
    mainGridRef: RefObject<HTMLDivElement | null>;
    stickyTop: number;
}

export function useStickyTableGroupRows({
    containerRef,
    enabled,
    getRowHeight,
    groups,
    headerHeight,
    mainGridRef,
    stickyTop,
}: GroupProps) {
    const [index, setIndex] = useState<null | number>(null);
    useEffect(() => {
        const main = mainGridRef.current?.firstElementChild;
        if (!enabled || !groups?.length || !main || !containerRef.current) return;
        const update = () => {
            const container = containerRef.current;
            if (!container) return;
            setIndex(
                visibleGroup(
                    groups,
                    getRowHeight,
                    headerHeight,
                    container.getBoundingClientRect().top - main.scrollTop,
                    stickyTop,
                ),
            );
        };
        update();
        main.addEventListener('scroll', update, { passive: true });
        window.addEventListener('scroll', update, true);
        window.addEventListener('resize', update);
        return () => {
            main.removeEventListener('scroll', update);
            window.removeEventListener('scroll', update, true);
            window.removeEventListener('resize', update);
        };
    }, [containerRef, enabled, getRowHeight, groups, headerHeight, mainGridRef, stickyTop]);
    return enabled && groups?.length ? index : null;
}

export function visibleGroup(
    groups: Group[],
    getRowHeight: (index: number) => number,
    headerHeight: number,
    offset: number,
    stickyTop: number,
) {
    let row = 0;
    let rowTop = headerHeight;
    let groupRow = 1;
    let index: null | number = null;
    // Walk the intervening rows once. Each group starts after the previous header and its items.
    for (let i = 0; i < groups.length; i++) {
        while (row < groupRow) rowTop += getRowHeight(row++);
        if (offset + rowTop <= stickyTop + getRowHeight(groupRow)) index = i;
        else if (index !== null) break;
        groupRow += groups[i].itemCount + 1;
    }
    return index;
}
