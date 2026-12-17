import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

const trustedSenderDir = resolve(process.cwd(), 'frontend/main/features/core/backend');
const expectedUrl = pathToFileURL(join(trustedSenderDir, '../renderer/index.html')).href;

vi.mock('electron', () => ({
    app: { isPackaged: true },
}));

describe('trusted-sender', () => {
    it('accepts requests from the application main frame and rejects subframes or foreign origins', async () => {
        const { assertTrustedSender, isTrustedSender } = await import('/@/main/features/core/backend/trusted-sender');
        const mainFrame = { url: expectedUrl };

        expect(
            isTrustedSender({
                sender: { mainFrame },
                senderFrame: mainFrame,
            } as any),
        ).toBe(true);

        expect(() =>
            assertTrustedSender({
                sender: { mainFrame },
                senderFrame: { url: expectedUrl },
            } as any),
        ).toThrow('Backend access requires the main frame');

        expect(
            isTrustedSender({
                sender: { mainFrame: { url: 'https://evil.example/index.html' } },
                senderFrame: { url: 'https://evil.example/index.html' },
            } as any),
        ).toBe(false);
    });
});
