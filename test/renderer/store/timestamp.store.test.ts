import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const idbMock = vi.hoisted(() => ({
    get: vi.fn(async () => undefined),
    set: vi.fn(async () => undefined),
}));

vi.mock('idb-keyval', () => ({
    del: vi.fn(async () => undefined),
    get: idbMock.get,
    set: idbMock.set,
}));

describe('timestamp.store persistence throttling', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.resetModules();
        vi.stubGlobal('indexedDB', {});
        idbMock.set.mockClear();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('skips duplicate timestamps and throttles IndexedDB writes', async () => {
        const { flushTimestampPersistence, setTimestamp } =
            await import('/@/renderer/store/timestamp.store');

        setTimestamp(10);
        setTimestamp(10);
        setTimestamp(11);
        setTimestamp(12);

        expect(idbMock.set).not.toHaveBeenCalled();

        vi.advanceTimersByTime(5000);
        expect(idbMock.set).toHaveBeenCalledTimes(1);
        expect(idbMock.set).toHaveBeenCalledWith('player-timestamp', 12);

        setTimestamp(12);
        flushTimestampPersistence();
        expect(idbMock.set).toHaveBeenCalledTimes(1);
    });
});
