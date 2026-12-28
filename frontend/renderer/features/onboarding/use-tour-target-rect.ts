import { useEffect, useState } from 'react';

export interface TourRect {
    height: number;
    left: number;
    top: number;
    width: number;
}

export interface TourTargetSelector {
    fallbackSelector?: string;
    selector: string;
}

export interface TourViewport {
    height: number;
    width: number;
}

const PAD = 6;
const SETTLE_WINDOW_MS = 420;
const RECT_EPSILON = 0.5;
const HIDDEN_ANCESTOR_SELECTOR =
    '[data-state="closed"], [data-state="exiting"], [data-occluded="true"], [aria-hidden="true"]';
const OBSERVED_ATTRIBUTES = [
    'class',
    'data-hidden',
    'data-occluded',
    'data-state',
    'data-tour',
    'style',
];

const getViewport = (): TourViewport => ({
    height: typeof window !== 'undefined' ? window.innerHeight : 720,
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
});

const areRectsEqual = (a: null | TourRect, b: null | TourRect): boolean => {
    if (a === b) return true;
    if (!a || !b) return false;
    return (
        Math.abs(a.top - b.top) < RECT_EPSILON &&
        Math.abs(a.left - b.left) < RECT_EPSILON &&
        Math.abs(a.width - b.width) < RECT_EPSILON &&
        Math.abs(a.height - b.height) < RECT_EPSILON
    );
};

const isElementMeasurable = (el: Element): boolean => {
    if (el.closest(HIDDEN_ANCESTOR_SELECTOR)) {
        return false;
    }
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
};

export const findTourTarget = (
    target: TourTargetSelector,
): null | { el: Element; rect: TourRect } => {
    const el =
        document.querySelector(target.selector) ??
        (target.fallbackSelector ? document.querySelector(target.fallbackSelector) : null);
    if (!el || !isElementMeasurable(el)) {
        return null;
    }
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) {
        return null;
    }
    return {
        el,
        rect: {
            height: r.height + PAD * 2,
            left: Math.max(0, r.left - PAD),
            top: Math.max(0, r.top - PAD),
            width: r.width + PAD * 2,
        },
    };
};

interface UseTourTargetRectOptions {
    isActive: boolean;
    resetKey: string;
    target: TourTargetSelector;
}

export const useTourTargetRect = ({
    isActive,
    resetKey,
    target,
}: UseTourTargetRectOptions): { targetRect: null | TourRect; viewport: TourViewport } => {
    const [targetRect, setTargetRect] = useState<null | TourRect>(null);
    const [viewport, setViewport] = useState<TourViewport>(getViewport);

    useEffect(() => {
        if (!isActive) {
            setTargetRect(null);
            return undefined;
        }

        let disposed = false;
        let rafId: null | number = null;
        let settleRafId: null | number = null;
        let highlightedEl: Element | null = null;
        let observedTargetEl: Element | null = null;

        const resizeObserver =
            typeof ResizeObserver !== 'undefined'
                ? new ResizeObserver(() => scheduleUpdate())
                : null;

        const syncHighlightedElement = (nextEl: Element | null) => {
            if (highlightedEl === nextEl) return;
            highlightedEl?.removeAttribute('data-tour-active');
            nextEl?.setAttribute('data-tour-active', 'true');
            highlightedEl = nextEl;

            if (resizeObserver && observedTargetEl !== nextEl) {
                if (observedTargetEl) resizeObserver.unobserve(observedTargetEl);
                if (nextEl) resizeObserver.observe(nextEl);
                observedTargetEl = nextEl;
            }
        };

        const measure = () => {
            if (disposed) return;
            const nextViewport = getViewport();
            setViewport((prev) =>
                prev.width === nextViewport.width && prev.height === nextViewport.height
                    ? prev
                    : nextViewport,
            );
            const found = findTourTarget(target);
            syncHighlightedElement(found?.el ?? null);
            const nextRect = found?.rect ?? null;
            setTargetRect((prev) => (areRectsEqual(prev, nextRect) ? prev : nextRect));
        };

        const scheduleUpdate = () => {
            if (disposed || rafId !== null) return;
            rafId = requestAnimationFrame(() => {
                rafId = null;
                measure();
            });
        };

        const settleUntil = performance.now() + SETTLE_WINDOW_MS;
        const settleLoop = () => {
            if (disposed) return;
            measure();
            if (performance.now() < settleUntil) {
                settleRafId = requestAnimationFrame(settleLoop);
            } else {
                settleRafId = null;
            }
        };

        measure();
        settleRafId = requestAnimationFrame(settleLoop);

        const mutationObserver = new MutationObserver(scheduleUpdate);
        mutationObserver.observe(document.body, {
            attributeFilter: OBSERVED_ATTRIBUTES,
            attributes: true,
            childList: true,
            subtree: true,
        });
        resizeObserver?.observe(document.documentElement);

        window.addEventListener('resize', scheduleUpdate);
        window.addEventListener('scroll', scheduleUpdate, true);
        document.addEventListener('transitionend', scheduleUpdate, true);
        document.addEventListener('animationend', scheduleUpdate, true);

        return () => {
            disposed = true;
            if (rafId !== null) cancelAnimationFrame(rafId);
            if (settleRafId !== null) cancelAnimationFrame(settleRafId);
            mutationObserver.disconnect();
            resizeObserver?.disconnect();
            syncHighlightedElement(null);
            window.removeEventListener('resize', scheduleUpdate);
            window.removeEventListener('scroll', scheduleUpdate, true);
            document.removeEventListener('transitionend', scheduleUpdate, true);
            document.removeEventListener('animationend', scheduleUpdate, true);
        };
    }, [isActive, resetKey, target]);

    return { targetRect, viewport };
};
