import { useCallback, useEffect, useRef, useState } from 'react';

type Listener = (inViewport: boolean) => void;

const elementListeners = new Map<Element, Set<Listener>>();
let sharedObserver: IntersectionObserver | null = null;

/**
 * Shared module-level singleton IntersectionObserver hook so virtualized cards/images
 * never allocate one native observer instance per item.
 */
export function useInViewport<T extends HTMLElement = HTMLDivElement>() {
    const [inViewport, setInViewport] = useState(() => typeof IntersectionObserver === 'undefined');
    const [node, setNode] = useState<null | T>(null);
    const cleanupRef = useRef<(() => void) | null>(null);

    const ref = useCallback((el: null | T) => {
        setNode(el);
    }, []);

    useEffect(() => {
        cleanupRef.current?.();
        cleanupRef.current = null;
        if (!node) return;
        cleanupRef.current = observeElement(node, setInViewport);
        return () => {
            cleanupRef.current?.();
            cleanupRef.current = null;
        };
    }, [node]);

    return { inViewport, ref };
}

function getSharedObserver(): IntersectionObserver | null {
    if (typeof IntersectionObserver === 'undefined') {
        return null;
    }
    if (!sharedObserver) {
        sharedObserver = new IntersectionObserver((entries) => {
            for (const entry of entries) {
                const listeners = elementListeners.get(entry.target);
                if (!listeners) continue;
                for (const listener of listeners) {
                    listener(entry.isIntersecting);
                }
            }
        });
    }
    return sharedObserver;
}

function observeElement(el: Element, listener: Listener): () => void {
    const observer = getSharedObserver();
    if (!observer) {
        listener(true);
        return () => {};
    }

    let listeners = elementListeners.get(el);
    if (!listeners) {
        listeners = new Set();
        elementListeners.set(el, listeners);
        observer.observe(el);
    }
    listeners.add(listener);

    return () => {
        const set = elementListeners.get(el);
        if (!set) return;
        set.delete(listener);
        if (set.size === 0) {
            elementListeners.delete(el);
            observer.unobserve(el);
            if (elementListeners.size === 0 && sharedObserver) {
                sharedObserver.disconnect();
                sharedObserver = null;
            }
        }
    };
}
