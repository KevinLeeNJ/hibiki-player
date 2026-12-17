import type { BackendEvent } from '/@/shared/backend/protocol';

type ServiceEventListener = (event: BackendEvent) => void;

const listeners = new Set<ServiceEventListener>();

export function dispatchBackendServiceEvent(
    event: BackendEvent,
    onError: (error: unknown, type: BackendEvent['type']) => void,
): void {
    for (const listener of listeners) {
        try {
            listener(event);
        } catch (error) {
            onError(error, event.type);
        }
    }
}

export function onBackendServiceEvent(listener: ServiceEventListener): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}
