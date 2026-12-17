const MAX_ACTIVE_LOAD_MS = 6000;

interface ActiveToken {
    release: () => void;
    timer: ReturnType<typeof setTimeout>;
}

const activeTokens = new Set<ActiveToken>();
const idleListeners = new Set<() => void>();

export function hasActiveVisibleImageLoads(): boolean {
    return activeTokens.size > 0;
}

export function onVisibleImageLoadsIdle(listener: () => void): () => void {
    idleListeners.add(listener);
    return () => {
        idleListeners.delete(listener);
    };
}

export function resetVisibleImageLoadsForTest(): void {
    for (const token of [...activeTokens]) {
        clearTimeout(token.timer);
    }
    activeTokens.clear();
}

export function trackVisibleImageLoad(): () => void {
    let released = false;
    const token: ActiveToken = {
        release: () => {
            if (released) return;
            released = true;
            clearTimeout(token.timer);
            activeTokens.delete(token);
            if (activeTokens.size === 0) {
                for (const listener of [...idleListeners]) {
                    try {
                        listener();
                    } catch {
                        // Isolate listener failures
                    }
                }
            }
        },
        timer: setTimeout(() => {
            token.release();
        }, MAX_ACTIVE_LOAD_MS),
    };
    activeTokens.add(token);
    return token.release;
}
