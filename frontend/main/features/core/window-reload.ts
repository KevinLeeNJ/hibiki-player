import type { BrowserWindow } from 'electron';

export async function reloadDevelopmentWindow(
    window: Pick<BrowserWindow, 'isDestroyed' | 'reload'>,
    stopAudio: () => Promise<void>,
    onStopError: (error: unknown) => void,
): Promise<void> {
    try {
        await stopAudio();
    } catch (error) {
        onStopError(error);
    }

    if (!window.isDestroyed()) window.reload();
}
