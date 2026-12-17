import { afterEach, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
    exists: vi.fn(),
    mkdir: vi.fn(),
    read: vi.fn(),
    warn: vi.fn(),
    write: vi.fn(),
}));

vi.mock('electron', () => ({
    app: { getAppPath: () => 'project', getPath: () => 'profile', isPackaged: false },
    shell: { readShortcutLink: fixture.read, writeShortcutLink: fixture.write },
}));
vi.mock('node:fs', () => ({ existsSync: fixture.exists, mkdirSync: fixture.mkdir }));
vi.mock('/@/main/logger', () => ({ default: { warn: fixture.warn } }));

afterEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
});

it.skipIf(process.platform !== 'win32')(
    'registers a named development shortcut only once',
    async () => {
        fixture.write.mockReturnValue(true);
        const { ensureWindowsMediaIdentity } = await import('/@/main/features/core/backend/windows-media-identity');
        ensureWindowsMediaIdentity();
        ensureWindowsMediaIdentity();

        expect(fixture.write).toHaveBeenCalledExactlyOnceWith(
            expect.stringMatching(/Hibiki[\\/]Hibiki\.lnk$/),
            'create',
            expect.objectContaining({
                appUserModelId: 'org.hibiki.player',
                args: 'dev',
                description: 'Hibiki',
                target: expect.stringMatching(/electron-vite\.cmd$/),
            }),
        );
    },
);

it.skipIf(process.platform !== 'win32')(
    'reuses the installer shortcut if the identity already matches',
    async () => {
        fixture.exists.mockReturnValue(true);
        fixture.read.mockReturnValue({ appUserModelId: 'org.hibiki.player' });
        const { ensureWindowsMediaIdentity } = await import('/@/main/features/core/backend/windows-media-identity');
        ensureWindowsMediaIdentity();
        expect(fixture.write).not.toHaveBeenCalled();
    },
);
