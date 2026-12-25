import { RefObject, useEffect } from 'react';

type DivRef = RefObject<HTMLDivElement | null>;

// Both sticky layers follow the same table, including horizontal window scroll.
export function useStickyPosition(
    containerRef: DivRef,
    headerRef: DivRef | null,
    groupRef: DivRef | null,
) {
    useEffect(() => {
        const container = containerRef.current;
        if (!container || (!headerRef && !groupRef)) return;
        const update = () => {
            const { left, width } = container.getBoundingClientRect();
            for (const element of [headerRef?.current, groupRef?.current]) {
                if (!element) continue;
                element.style.left = left + 'px';
                element.style.width = width + 'px';
            }
        };
        let frame: null | number = null;
        const schedule = () => {
            if (frame !== null) return;
            frame = requestAnimationFrame(() => {
                frame = null;
                update();
            });
        };
        const observer =
            typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
        observer?.observe(container);
        update();
        window.addEventListener('resize', update);
        window.addEventListener('scroll', update, true);
        return () => {
            if (frame !== null) cancelAnimationFrame(frame);
            observer?.disconnect();
            window.removeEventListener('resize', update);
            window.removeEventListener('scroll', update, true);
        };
    }, [containerRef, headerRef, groupRef]);
}
