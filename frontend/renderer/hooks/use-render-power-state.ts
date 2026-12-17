import { useSyncExternalStore } from 'react';

export type RenderPowerState = 'active' | 'occluded-or-hidden' | 'visible-unfocused';

let windowFocused = true;
const listeners = new Set<() => void>();
let subscribed = false;

const notify = () => {
    for (const listener of listeners) {
        listener();
    }
};

const ensureListeners = () => {
    if (subscribed || typeof window === 'undefined' || typeof document === 'undefined') {
        return;
    }
    subscribed = true;
    windowFocused = typeof document.hasFocus === 'function' ? document.hasFocus() || true : true;
    window.addEventListener('focus', () => {
        windowFocused = true;
        notify();
    });
    window.addEventListener('blur', () => {
        windowFocused = false;
        notify();
    });
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && typeof document.hasFocus === 'function') {
            // Sync focus when returning from hidden/occluded state.
            windowFocused = document.hasFocus() || windowFocused;
        }
        notify();
    });
};

export function getRenderPowerState(): RenderPowerState {
    if (typeof document !== 'undefined' && document.hidden) {
        return 'occluded-or-hidden';
    }
    if (!windowFocused) {
        return 'visible-unfocused';
    }
    return 'active';
}

/**
 * Three-tier render power state machine:
 * - `active`: foreground focused window -> 100% fluid effects
 * - `visible-unfocused`: split-screen / unfocused -> keep lyrics & transitions, pause ambient drift & pointer specular
 * - `occluded-or-hidden`: minimized / Cmd+H / occluded -> freeze animations to 0 FPS
 */
export function useRenderPowerState(): RenderPowerState {
    return useSyncExternalStore(subscribe, getRenderPowerState, () => 'active');
}

function subscribe(listener: () => void): () => void {
    ensureListeners();
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}
