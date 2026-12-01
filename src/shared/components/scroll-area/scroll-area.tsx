import { autoScrollForElements } from '@atlaskit/pragmatic-drag-and-drop-auto-scroll/element';
import clsx from 'clsx';
import { useOverlayScrollbars } from 'overlayscrollbars-react';
import { forwardRef, Ref, useEffect, useRef, useState } from 'react';

import styles from './scroll-area.module.css';
import './scroll-area.css';

import { useMergedRef } from '/@/shared/hooks/use-merged-ref';
import { DragData, DragTarget } from '/@/shared/types/drag-and-drop';

interface ScrollAreaProps extends React.ComponentPropsWithoutRef<'div'> {
    allowDragScroll?: boolean;
    debugScrollPosition?: boolean;
    scrollHideDelay?: number;
    scrollX?: boolean;
    scrollY?: boolean;
}

const IS_MACOS =
    typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || navigator.userAgent);

export const ScrollArea = forwardRef((props: ScrollAreaProps, ref: Ref<HTMLDivElement>) => {
    const {
        allowDragScroll,
        children,
        className,
        scrollHideDelay,
        scrollX = false,
        scrollY = true,
        style,
        ...htmlProps
    } = props;

    const containerRef = useRef<HTMLDivElement>(null);
    const [scroller, setScroller] = useState<HTMLElement | null>(null);

    const [initialize, osInstance] = useOverlayScrollbars({
        defer: false,
        options: {
            overflow: { x: scrollX ? 'scroll' : 'hidden', y: scrollY ? 'scroll' : 'hidden' },
            scrollbars: {
                autoHide: 'leave',
                autoHideDelay: scrollHideDelay || 500,
                pointers: ['mouse', 'pen', 'touch'],
                theme: 'feishin-os-scrollbar',
                visibility: 'visible',
            },
        },
    });

    useEffect(() => {
        const { current: root } = containerRef;

        let autoScrollCleanup: (() => void) | null = null;

        if (scroller && root) {
            if (!IS_MACOS) {
                initialize({
                    elements: { viewport: scroller },
                    target: root,
                });
            }

            if (allowDragScroll) {
                autoScrollCleanup = autoScrollForElements({
                    canScroll: (args) => {
                        const data = args.source.data as unknown as DragData<unknown>;
                        if (data.type === DragTarget.TABLE_COLUMN) return false;
                        return true;
                    },
                    element: scroller,
                    getAllowedAxis: () => 'vertical',
                    getConfiguration: () => ({ maxScrollSpeed: 'standard' }),
                });
            }
        }

        return () => {
            if (autoScrollCleanup) {
                autoScrollCleanup();
            }

            if (!IS_MACOS) {
                osInstance()?.destroy();
            }
        };
    }, [allowDragScroll, initialize, osInstance, scroller]);

    const mergedRef = useMergedRef(ref, containerRef);
    const nativeOverflowStyle = IS_MACOS
        ? {
              overflowX: (scrollX ? 'auto' : 'hidden') as 'auto' | 'hidden',
              overflowY: (scrollY ? 'auto' : 'hidden') as 'auto' | 'hidden',
              ...style,
          }
        : style;

    return (
        <div
            className={clsx(styles.scrollArea, className)}
            ref={(el) => {
                setScroller(el);
                mergedRef(el);
            }}
            style={nativeOverflowStyle}
            {...htmlProps}
        >
            {children}
        </div>
    );
});
