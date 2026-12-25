import clsx from 'clsx';
import { type CSSProperties, memo, useEffect, useRef, useState } from 'react';

import styles from './skeleton.module.css';

import { useDocumentVisible } from '/@/renderer/hooks/use-document-visible';

const skeletonListeners = new Map<Element, (visible: boolean) => void>();
let sharedSkeletonObserver: IntersectionObserver | null = null;

interface SkeletonProps {
    baseColor?: string;
    borderRadius?: string;
    className?: string;
    containerClassName?: string;
    count?: number;
    direction?: 'ltr' | 'rtl';
    enableAnimation?: boolean;
    height?: number | string;
    inline?: boolean;
    isCentered?: boolean;
    style?: CSSProperties;
    width?: number | string;
}

export function BaseSkeleton({
    baseColor,
    borderRadius,
    className,
    containerClassName,
    count = 1,
    direction = 'ltr',
    enableAnimation = true,
    height,
    inline,
    isCentered,
    style,
    width,
}: SkeletonProps) {
    const containerRef = useRef<HTMLDivElement>(null);
    const [isInViewport, setIsInViewport] = useState(false);
    const isDocumentVisible = useDocumentVisible();

    useEffect(() => {
        if (!enableAnimation) {
            setIsInViewport(false);
            return;
        }

        const element = containerRef.current;
        if (!element) {
            return;
        }

        return observeSkeletonElement(element, setIsInViewport);
    }, [enableAnimation, count, inline, isCentered, direction]);

    const shouldAnimate = enableAnimation && isDocumentVisible && isInViewport;

    const skeletonStyle: CSSProperties = {
        ...style,
        ...(baseColor && { ['--base-color' as string]: baseColor }),
        ...(borderRadius && { ['--skeleton-border-radius' as string]: borderRadius }),
        ...(height !== undefined && {
            height: typeof height === 'number' ? `${height}px` : height,
        }),
        ...(width !== undefined && { width: typeof width === 'number' ? `${width}px` : width }),
    };

    const containerClasses = clsx(styles.skeletonContainer, containerClassName, {
        [styles.centered]: isCentered,
        [styles.inline]: inline,
        [styles.rtl]: direction === 'rtl',
    });

    const skeletonClasses = clsx(styles.skeleton, className, {
        [styles.animated]: shouldAnimate,
    });

    if (count <= 1) {
        return (
            <div className={containerClasses} ref={containerRef}>
                <div className={skeletonClasses} style={skeletonStyle} />
            </div>
        );
    }

    return (
        <div
            className={clsx(containerClasses, styles.skeletonWrapper)}
            dir={direction}
            ref={containerRef}
        >
            {Array.from({ length: count }, (_, i) => (
                <div className={skeletonClasses} key={i} style={skeletonStyle} />
            ))}
        </div>
    );
}

function observeSkeletonElement(
    element: Element,
    callback: (visible: boolean) => void,
): () => void {
    if (typeof IntersectionObserver === 'undefined') {
        callback(true);
        return () => {};
    }
    if (!sharedSkeletonObserver) {
        sharedSkeletonObserver = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    skeletonListeners.get(entry.target)?.(Boolean(entry.isIntersecting));
                }
            },
            { threshold: 0.01 },
        );
    }
    skeletonListeners.set(element, callback);
    sharedSkeletonObserver.observe(element);
    return () => {
        skeletonListeners.delete(element);
        sharedSkeletonObserver?.unobserve(element);
        if (skeletonListeners.size === 0 && sharedSkeletonObserver) {
            sharedSkeletonObserver.disconnect();
            sharedSkeletonObserver = null;
        }
    };
}

export const Skeleton = memo(BaseSkeleton);

Skeleton.displayName = 'Skeleton';
