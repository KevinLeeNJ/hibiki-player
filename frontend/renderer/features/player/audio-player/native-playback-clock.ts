import type { AudioSnapshot } from '/@/shared/backend/audio';

const MAX_EXTRAPOLATION_MS = 6000;

let anchor:
    | undefined
    | {
          duration?: number;
          instanceId?: AudioSnapshot['instanceId'];
          position: number;
          received: number;
          running: boolean;
          speed: number;
          stalled?: boolean;
          transitionRateMismatch?: boolean;
      };

const transitionListeners = new Set<() => void>();
const runningListeners = new Set<() => void>();
const resyncListeners = new Set<() => void>();

// Word-level lyric fill runs on Web Animations timelines that only pause through AMLL's
// playing flag, so consumers must re-render when the transport stalls (seek into unbuffered
// data, underrun) even though the anchored position stays frozen.
const publish = (next: typeof anchor, seeking = false): void => {
    const wasRunning = anchor?.running ?? true;
    const wasRateMismatch = nativeTransitionRateMismatch();
    anchor = next;
    if (wasRateMismatch !== nativeTransitionRateMismatch()) {
        for (const listener of transitionListeners) listener();
    }
    const isRunning = next?.running ?? true;
    if (wasRunning !== isRunning) {
        for (const listener of runningListeners) listener();
    }
    if (seeking || wasRunning !== isRunning) {
        for (const listener of resyncListeners) listener();
    }
};

export function clearNativePlaybackClock(): void {
    publish(undefined);
}

export function freezeNativePlaybackClock(): void {
    const position = nativePlaybackTimeMs();
    if (anchor && position !== undefined) {
        publish({
            ...anchor,
            position: position / 1000,
            received: performance.now(),
            running: false,
        });
    }
}

/** True while the native transport advances; without a native session the caller's own clock rules. */
export function nativePlaybackRunning(): boolean {
    return anchor?.running ?? true;
}

export function nativePlaybackTimeMs(): number | undefined {
    if (!anchor) {
        return undefined;
    }
    const elapsed = anchor.running
        ? Math.min(MAX_EXTRAPOLATION_MS, Math.max(0, performance.now() - anchor.received)) *
          anchor.speed
        : 0;
    const projectedMs = anchor.position * 1000 + elapsed;
    if (anchor.duration && anchor.duration > 0) {
        return Math.min(projectedMs, anchor.duration * 1000);
    }
    return projectedMs;
}

export function nativeTransitionRateMismatch(): boolean {
    return anchor?.transitionRateMismatch ?? false;
}

export function resumeNativePlaybackClock(): void {
    if (!anchor || anchor.running || anchor.stalled) {
        return;
    }
    publish({ ...anchor, received: performance.now(), running: true }, true);
}

export function seekNativePlaybackClock(position: number, speed: number): void {
    publish(
        { ...anchor, position, received: performance.now(), running: false, speed, stalled: true },
        true,
    );
}

export function setNativePlaybackSpeed(speed: number): void {
    if (!anchor) {
        return;
    }
    const position = nativePlaybackTimeMs();
    publish(
        {
            ...anchor,
            position: position !== undefined ? position / 1000 : anchor.position,
            received: performance.now(),
            speed,
        },
        true,
    );
}

export function subscribeNativePlaybackResync(listener: () => void): () => void {
    resyncListeners.add(listener);
    return () => {
        resyncListeners.delete(listener);
    };
}

export function subscribeNativePlaybackRunning(listener: () => void): () => void {
    runningListeners.add(listener);
    return () => {
        runningListeners.delete(listener);
    };
}

export function subscribeNativeTransitionRateMismatch(listener: () => void): () => void {
    transitionListeners.add(listener);
    return () => {
        transitionListeners.delete(listener);
    };
}

export function updateNativePlaybackClock(snapshot: AudioSnapshot, speed: number): void {
    const stalled = snapshot.buffering || snapshot.ended || Boolean(snapshot.error);
    // A seamless handoff has no pause edge. Reset the previous track's lyric clock
    // at the first actual position, including any already-played overlap.
    const trackChanged = anchor?.instanceId !== snapshot.instanceId;
    publish(
        {
            duration: snapshot.duration > 0 ? snapshot.duration : undefined,
            instanceId: snapshot.instanceId,
            position: snapshot.position,
            received: performance.now(),
            running: !snapshot.paused && !stalled,
            speed,
            stalled,
            transitionRateMismatch: snapshot.transitionRateMismatch,
        },
        trackChanged,
    );
}
