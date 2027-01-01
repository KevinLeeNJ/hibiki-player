export type ImageLoadPriority = 'high' | 'low' | 'normal';

export interface ScheduledImageHandle {
    cancel: () => void;
    release: () => void;
}

interface ActiveSlot {
    priority: ImageLoadPriority;
    released: boolean;
    timer: ReturnType<typeof setTimeout>;
}

interface QueuedTask {
    cancelled: boolean;
    onGrant: (release: () => void) => void;
    priority: ImageLoadPriority;
}

const MAX_ACTIVE_HIGH = 4;
const MAX_ACTIVE_NORMAL = 6;
const MAX_ACTIVE_LOW = 2;
const MAX_ACTIVE_LOAD_MS = 10_000;

const highQueue: QueuedTask[] = [];
const normalQueue: QueuedTask[] = [];
const lowQueue: QueuedTask[] = [];
const activeSlots = new Set<ActiveSlot>();
const idleListeners = new Set<() => void>();

let activeHigh = 0;
let activeNormal = 0;
let activeLow = 0;

export function hasActiveForegroundImageLoads(): boolean {
    return activeHigh > 0 || activeNormal > 0 || highQueue.length > 0 || normalQueue.length > 0;
}

export function onForegroundImageLoadsIdle(listener: () => void): () => void {
    idleListeners.add(listener);
    return () => {
        idleListeners.delete(listener);
    };
}

export function resetImageSchedulerForTest(): void {
    for (const slot of [...activeSlots]) {
        clearTimeout(slot.timer);
    }
    activeSlots.clear();
    highQueue.length = 0;
    normalQueue.length = 0;
    lowQueue.length = 0;
    activeHigh = 0;
    activeNormal = 0;
    activeLow = 0;
    idleListeners.clear();
}

export function scheduleImageLoad(
    priority: ImageLoadPriority,
    onGrant: (release: () => void) => void,
): ScheduledImageHandle {
    if (canStart(priority)) {
        const release = acquireSlot(priority);
        onGrant(release);
        return {
            cancel: release,
            release,
        };
    }

    let releaseFn: (() => void) | null = null;
    const task: QueuedTask = {
        cancelled: false,
        onGrant: (release) => {
            if (task.cancelled) {
                release();
                return;
            }
            releaseFn = () => {
                release();
                releaseFn = null;
            };
            onGrant(releaseFn);
        },
        priority,
    };
    queueFor(priority).push(task);

    return {
        cancel: () => {
            task.cancelled = true;
            const list = queueFor(priority);
            const idx = list.indexOf(task);
            if (idx !== -1) {
                list.splice(idx, 1);
            }
            releaseFn?.();
            releaseFn = null;
            notifyIdleIfReady();
        },
        release: () => {
            releaseFn?.();
            releaseFn = null;
        },
    };
}

export function trackForegroundImageLoad(priority: 'high' | 'normal' = 'normal'): () => void {
    return acquireSlot(priority);
}

function acquireSlot(priority: ImageLoadPriority): () => void {
    if (priority === 'high') activeHigh += 1;
    else if (priority === 'low') activeLow += 1;
    else activeNormal += 1;

    const slot: ActiveSlot = {
        priority,
        released: false,
        timer: setTimeout(() => {
            releaseSlot(slot);
        }, MAX_ACTIVE_LOAD_MS),
    };
    activeSlots.add(slot);
    return () => releaseSlot(slot);
}

function canStart(priority: ImageLoadPriority): boolean {
    if (priority === 'high') {
        return activeHigh < MAX_ACTIVE_HIGH;
    }
    if (priority === 'normal') {
        return activeNormal < MAX_ACTIVE_NORMAL && highQueue.length === 0;
    }
    return (
        activeLow < MAX_ACTIVE_LOW &&
        activeHigh === 0 &&
        activeNormal === 0 &&
        highQueue.length === 0 &&
        normalQueue.length === 0
    );
}

function notifyIdleIfReady(): void {
    if (activeHigh > 0 || activeNormal > 0 || highQueue.length > 0 || normalQueue.length > 0) {
        return;
    }
    for (const listener of [...idleListeners]) {
        try {
            listener();
        } catch {
            // Isolate listener failures.
        }
    }
}

function pump(): void {
    let task = takeNext();
    while (task) {
        const release = acquireSlot(task.priority);
        try {
            task.onGrant(release);
        } catch {
            release();
        }
        task = takeNext();
    }
}

function queueFor(priority: ImageLoadPriority): QueuedTask[] {
    if (priority === 'high') return highQueue;
    if (priority === 'low') return lowQueue;
    return normalQueue;
}

function releaseSlot(slot: ActiveSlot): void {
    if (slot.released) return;
    slot.released = true;
    clearTimeout(slot.timer);
    activeSlots.delete(slot);

    if (slot.priority === 'high') activeHigh = Math.max(0, activeHigh - 1);
    else if (slot.priority === 'low') activeLow = Math.max(0, activeLow - 1);
    else activeNormal = Math.max(0, activeNormal - 1);

    pump();
    notifyIdleIfReady();
}

function takeNext(): QueuedTask | undefined {
    while (highQueue.length > 0 && canStart('high')) {
        const task = highQueue.shift()!;
        if (!task.cancelled) return task;
    }
    while (normalQueue.length > 0 && canStart('normal')) {
        // LIFO so fast-scrolling loads latest visible items first.
        const task = normalQueue.pop()!;
        if (!task.cancelled) return task;
    }
    while (lowQueue.length > 0 && canStart('low')) {
        const task = lowQueue.shift()!;
        if (!task.cancelled) return task;
    }
    return undefined;
}
