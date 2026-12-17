import { app, IpcMainEvent, IpcMainInvokeEvent } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Host services only answer the application's own main frame. */
export function assertTrustedSender(event: IpcMainEvent | IpcMainInvokeEvent): void {
    if (event.senderFrame !== event.sender.mainFrame) {
        throw new Error('Backend access requires the main frame');
    }
    const expected = new URL(
        (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) ||
            pathToFileURL(join(__dirname, '../renderer/index.html')).href,
    );
    const source = new URL(event.senderFrame.url);
    if (source.origin !== expected.origin || source.pathname !== expected.pathname) {
        throw new Error('Untrusted backend caller');
    }
}

export function isTrustedSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
    try {
        assertTrustedSender(event);
        return true;
    } catch {
        return false;
    }
}
