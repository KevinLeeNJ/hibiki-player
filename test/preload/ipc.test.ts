import { afterEach, describe, expect, it, vi } from 'vitest';

const mockIpcRenderer = {
    removeAllListeners: vi.fn(),
    removeListener: vi.fn(),
    send: vi.fn(),
};

vi.mock('electron', () => ({
    ipcRenderer: mockIpcRenderer,
}));

describe('preload ipc allowlist', () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it('permits allowlisted channels and drops unknown send or listener channels', async () => {
        const { ipc } = await import('/@/preload/ipc');
        const listener = vi.fn();

        ipc.send('settings-set', { property: 'theme', value: 'dark' });
        ipc.send('arbitrary-shell-exec', 'calc.exe');
        expect(mockIpcRenderer.send).toHaveBeenCalledTimes(1);
        expect(mockIpcRenderer.send).toHaveBeenCalledWith('settings-set', {
            property: 'theme',
            value: 'dark',
        });

        ipc.removeListener('update-available', listener);
        ipc.removeListener('untrusted-channel', listener);
        expect(mockIpcRenderer.removeListener).toHaveBeenCalledTimes(1);
        expect(mockIpcRenderer.removeListener).toHaveBeenCalledWith('update-available', listener);

        ipc.removeAllListeners('renderer-open-settings');
        ipc.removeAllListeners('untrusted-channel');
        expect(mockIpcRenderer.removeAllListeners).toHaveBeenCalledTimes(1);
        expect(mockIpcRenderer.removeAllListeners).toHaveBeenCalledWith('renderer-open-settings');
    });
});
