import { listen, type UnlistenFn } from '@tauri-apps/api/event';

export type TauriEventListener = (payload: any) => void;
export type TauriListenFn = typeof listen;

export class TauriEventHub {
    private listeners = new Map<string, Set<TauriEventListener>>();
    private unlisteners = new Map<string, Promise<UnlistenFn>>();

    constructor(private readonly listenFn: TauriListenFn = listen) {}

    dispatch(channel: string, payload: unknown): void {
        const bucket = this.listeners.get(channel);
        if (!bucket || bucket.size === 0) return;
        for (const fn of [...bucket]) {
            try {
                fn(payload);
            } catch {
                // Isolate individual listener errors
            }
        }
    }

    off(channel: string, listener: TauriEventListener): void {
        const bucket = this.listeners.get(channel);
        if (!bucket) return;
        bucket.delete(listener);
        if (bucket.size === 0) {
            this.teardownChannel(channel);
        }
    }

    on(channel: string, listener: TauriEventListener): () => void {
        let bucket = this.listeners.get(channel);
        if (!bucket) {
            bucket = new Set();
            this.listeners.set(channel, bucket);
        }
        bucket.add(listener);
        this.ensureSubscribed(channel);
        return () => this.off(channel, listener);
    }

    removeAllListeners(channel: string): void {
        this.listeners.delete(channel);
        this.teardownChannel(channel);
    }

    private ensureSubscribed(channel: string): void {
        if (this.unlisteners.has(channel)) return;

        const subPromise = this.listenFn(channel, (event) => {
            const bucket = this.listeners.get(channel);
            if (!bucket || bucket.size === 0) return;
            for (const fn of [...bucket]) {
                try {
                    fn(event.payload);
                } catch {
                    // Isolate individual listener errors
                }
            }
        });
        this.unlisteners.set(channel, subPromise);
    }

    private teardownChannel(channel: string): void {
        this.listeners.delete(channel);
        const subPromise = this.unlisteners.get(channel);
        if (!subPromise) return;
        this.unlisteners.delete(channel);
        void subPromise
            .then((unlisten) => unlisten())
            .catch(() => {
                // Ignore unlisten errors during teardown
            });
    }
}
