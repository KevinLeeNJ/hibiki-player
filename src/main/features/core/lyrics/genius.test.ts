import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
    app: { getPath: () => tmpdir() },
}));
vi.mock('/@/main/logger', () => ({
    default: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

describe('Step 1 security validations', () => {
    const tempDirs: string[] = [];

    afterEach(async () => {
        await Promise.all(tempDirs.map((dir) => rm(dir, { force: true, recursive: true })));
        tempDirs.length = 0;
    });

    it('rejects non-Genius or non-HTTPS URLs in genius lyrics fetcher', async () => {
        const { getLyricsBySongId, isValidGeniusLyricsUrl } = await import('./genius');

        expect(
            isValidGeniusLyricsUrl('https://genius.com/Rick-astley-never-gonna-give-you-up-lyrics'),
        ).toBe(true);
        expect(isValidGeniusLyricsUrl('http://genius.com/song')).toBe(false);
        expect(isValidGeniusLyricsUrl('http://169.254.169.254/latest/meta-data')).toBe(false);
        expect(isValidGeniusLyricsUrl('https://evil-genius.com/song')).toBe(false);

        await expect(getLyricsBySongId('http://127.0.0.1:8080/secret')).resolves.toBeNull();
    });

    it('rejects disallowed file extensions in readLocalImageFile', async () => {
        const { readLocalImageFile } = await import('../tag-editor/taglib-service');
        const dir = await mkdtemp(join(tmpdir(), 'feishin-img-test-'));
        tempDirs.push(dir);

        const secretPath = join(dir, 'secret.txt');
        const validPng = join(dir, 'cover.png');
        await writeFile(secretPath, 'not-an-image');
        await writeFile(validPng, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

        await expect(readLocalImageFile(secretPath)).rejects.toThrow('Unsupported image extension');
        await expect(readLocalImageFile(validPng)).resolves.toMatchObject({
            mimeType: 'image/png',
        });
    });
});
