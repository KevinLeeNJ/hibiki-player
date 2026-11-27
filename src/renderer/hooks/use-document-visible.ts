import { useSyncExternalStore } from 'react';

/** Tracks document visibility so GPU/WebGL animations pause while the window is minimized. */
export function useDocumentVisible(): boolean {
    return useSyncExternalStore(subscribe, getSnapshot, () => true);
}

function getSnapshot(): boolean {
    return typeof document === 'undefined' ? true : !document.hidden;
}

function subscribe(onChange: () => void): () => void {
    if (typeof document === 'undefined') {
        return () => {};
    }
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
}
