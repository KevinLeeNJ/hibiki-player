import { createElectronDesktopBridge } from './electron-bridge';
import { createTauriDesktopBridge } from './tauri-bridge';

import {
    type DesktopBridge,
    type DesktopHostKind,
    detectDesktopHost,
    isDesktopRuntime,
    type RawPreloadBridge,
} from '/@/shared/desktop-bridge';

let activeBridge: DesktopBridge | null = null;
let initPromise: null | Promise<DesktopBridge | null> = null;
let initialized = false;

export function getDesktopBridge(): DesktopBridge | null {
    if (activeBridge) {
        return activeBridge;
    }

    if (typeof window !== 'undefined' && window.api) {
        return window.api;
    }

    const globalApi = (globalThis as unknown as { api?: DesktopBridge }).api;
    if (globalApi) {
        return globalApi;
    }

    return null;
}

export function getDesktopHost(): DesktopHostKind {
    if (activeBridge?.runtimeInfo?.host) {
        return activeBridge.runtimeInfo.host;
    }

    return detectDesktopHost();
}

export async function initDesktopBridge(): Promise<DesktopBridge | null> {
    if (initialized) {
        return activeBridge;
    }

    if (initPromise) {
        return initPromise;
    }

    initPromise = (async () => {
        const host = detectDesktopHost();
        if (host === 'web') {
            initialized = true;
            return null;
        }

        if (host === 'tauri') {
            const bridge = await createTauriDesktopBridge();
            activeBridge = bridge;
            tryExposeWindowApiAlias(bridge);
            initialized = true;
            return bridge;
        }

        if (host === 'electron' && typeof window !== 'undefined' && window.api) {
            const bridge = await createElectronDesktopBridge(
                window.api as unknown as RawPreloadBridge,
            );
            activeBridge = bridge;
            tryExposeWindowApiAlias(bridge);
            initialized = true;
            return bridge;
        }

        initialized = true;
        return activeBridge;
    })();

    try {
        return await initPromise;
    } finally {
        initPromise = null;
    }
}

export function isDesktop(): boolean {
    if (activeBridge !== null) {
        return true;
    }

    return isDesktopRuntime();
}

export function resetDesktopBridge(): void {
    activeBridge = null;
    initialized = false;
    initPromise = null;
}

export function setDesktopBridge(bridge: DesktopBridge | null): void {
    activeBridge = bridge;
    initialized = bridge !== null;
    initPromise = null;
    if (bridge) {
        tryExposeWindowApiAlias(bridge);
    }
}

function tryExposeWindowApiAlias(bridge: DesktopBridge): void {
    if (typeof window === 'undefined') {
        return;
    }

    const descriptor = Object.getOwnPropertyDescriptor(window, 'api');
    if (!descriptor || descriptor.writable) {
        (window as unknown as { api: DesktopBridge }).api = bridge;
    }
}
