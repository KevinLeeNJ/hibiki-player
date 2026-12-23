import { useInView } from 'motion/react';
import { RefObject, useEffect } from 'react';

import { useWindowSettings } from '/@/renderer/store/settings.store';
import { Platform } from '/@/shared/types/types';

type DivRef = RefObject<HTMLDivElement | null>;
interface HeaderProps {
    containerRef: DivRef;
    enabled: boolean;
    headerRef: DivRef;
    mainGridRef: DivRef;
    pinnedLeftColumnRef: DivRef;
    pinnedRightColumnRef: DivRef;
    stickyHeaderMainRef: DivRef;
}

export function useStickyTableHeader({
    containerRef,
    enabled,
    headerRef,
    mainGridRef,
    pinnedLeftColumnRef,
    pinnedRightColumnRef,
    stickyHeaderMainRef,
}: HeaderProps) {
    const { windowBarStyle } = useWindowSettings();
    const bar = windowBarStyle === Platform.WINDOWS || windowBarStyle === Platform.MACOS;
    const margin = bar ? '-130px 0px 0px 0px' : '-100px 0px 0px 0px';
    const headerVisible = useInView(headerRef, { margin });
    const isTableInView = useInView(containerRef, { margin });
    const shouldShowStickyHeader = enabled && !headerVisible && isTableInView;

    useEffect(() => {
        const header = stickyHeaderMainRef.current;
        const main = mainGridRef.current?.firstElementChild;
        if (!shouldShowStickyHeader || !header || !main) return;
        const pinned = [
            pinnedLeftColumnRef.current?.firstElementChild,
            pinnedRightColumnRef.current?.firstElementChild,
        ];
        const syncMain = () => {
            header.scrollTo({ behavior: 'instant', left: main.scrollLeft });
            for (const pane of pinned) pane?.scrollTo({ behavior: 'instant', top: main.scrollTop });
        };
        const sync = (event: Event) => {
            const pane = event.currentTarget as Element;
            if (pane === main) syncMain();
            else if (pane === header) main.scrollTo({ behavior: 'instant', left: pane.scrollLeft });
            else main.scrollTo({ behavior: 'instant', top: pane.scrollTop });
        };
        const panes = [main, header, ...pinned];
        let frame = requestAnimationFrame(() => {
            frame = requestAnimationFrame(syncMain);
        });
        for (const pane of panes) pane?.addEventListener('scroll', sync);
        return () => {
            cancelAnimationFrame(frame);
            for (const pane of panes) pane?.removeEventListener('scroll', sync);
        };
    }, [
        shouldShowStickyHeader,
        mainGridRef,
        pinnedLeftColumnRef,
        pinnedRightColumnRef,
        stickyHeaderMainRef,
    ]);
    return { isTableInView, shouldShowStickyHeader, stickyTop: bar ? 95 : 65 };
}
