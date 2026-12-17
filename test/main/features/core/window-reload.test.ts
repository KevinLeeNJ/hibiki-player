import { expect, it, vi } from 'vitest';

import { reloadDevelopmentWindow } from '/@/main/features/core/window-reload';

it('stops native playback before reloading only the development window', async () => {
    const window = { isDestroyed: () => false, reload: vi.fn() };
    let release!: () => void;
    const stop = () =>
        new Promise<void>((resolve) => {
            release = resolve;
        });

    const reloaded = reloadDevelopmentWindow(window, stop, vi.fn());
    expect(window.reload).not.toHaveBeenCalled();
    release();
    await reloaded;
    expect(window.reload).toHaveBeenCalledOnce();
});

it('reports a stop failure and skips reload if the window closed', async () => {
    const window = { isDestroyed: () => true, reload: vi.fn() };
    const error = new Error('Backend is stopping');
    const report = vi.fn();
    await reloadDevelopmentWindow(
        window,
        async () => {
            throw error;
        },
        report,
    );
    expect(report).toHaveBeenCalledWith(error);
    expect(window.reload).not.toHaveBeenCalled();
});
