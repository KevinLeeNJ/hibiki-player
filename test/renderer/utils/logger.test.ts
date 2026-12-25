// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';

const send = vi.hoisted(() => vi.fn());
vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({ ipc: { send } }),
}));

it('applies renderer log thresholds locally without sending desktop commands', async () => {
    vi.useFakeTimers();
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
        const { logger } = await import('/@/renderer/utils/logger');
        logger.updateLogLevel('info');
        logger.debug('hidden');
        logger.info('visible');
        vi.advanceTimersByTime(200);
        expect(output).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('visible'));

        logger.updateLogLevel('debug');
        logger.debug('diagnostic');
        vi.advanceTimersByTime(200);
        expect(output).toHaveBeenLastCalledWith(expect.stringContaining('diagnostic'));
        expect(send).not.toHaveBeenCalled();
    } finally {
        output.mockRestore();
        vi.useRealTimers();
    }
});
