import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { BackendClient } from '../../../../backend-helpers/client';
import { backendExecutablePath } from '../../../../backend-helpers/executable';

import { BackendEvent } from '/@/shared/backend/protocol';

const executable = backendExecutablePath(join(process.cwd(), 'target/debug'));

const TINY_PNG = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

function makeMinimalWav(): Buffer {
    const buf = Buffer.alloc(48);
    buf.write('RIFF', 0, 'ascii');
    buf.writeUInt32LE(40, 4);
    buf.write('WAVEfmt ', 8, 'ascii');
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(44100, 24);
    buf.writeUInt32LE(88200, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write('data', 36, 'ascii');
    buf.writeUInt32LE(4, 40);
    return buf;
}

describe('Rust desktop-core migrated services integration', () => {
    const tempDirs: string[] = [];
    const clients: BackendClient[] = [];

    afterEach(async () => {
        for (const client of clients.splice(0)) {
            await client.stop().catch(() => {});
        }
        for (const dir of tempDirs.splice(0)) {
            rmSync(dir, { force: true, recursive: true });
        }
    });

    it('handles cover-art, settings/custom-css, themes, tag-editor, furigana, and remote over IPC', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'hibiki-services-int-'));
        tempDirs.push(dir);
        const client = await BackendClient.start(executable, () => {});
        clients.push(client);

        const events: BackendEvent[] = [];
        client.onEvent((e) => events.push(e));

        // 1. Settings & Custom CSS
        await client.request('settingsInit', {
            defaults: { window_enable_tray: true },
            storeDir: dir,
        });
        expect(
            (await client.request('settingsGet', { property: 'window_enable_tray' })).value,
        ).toBe(true);
        await client.request('settingsSet', { property: 'custom.flag', value: 'yes' });
        expect((await client.request('settingsGet', { property: 'custom.flag' })).value).toBe(
            'yes',
        );
        await client.request('customCssSave', { content: 'body { color: #abc; }' });
        const css = (await client.request('customCssGet')).data as {
            content: string;
            exists: boolean;
        };
        expect(css.exists).toBe(true);
        expect(css.content).toBe('body { color: #abc; }');

        // 2. Custom Themes
        const themesDir = join(dir, 'Themes');
        await client.request('customThemesInit', { themesDir });
        writeFileSync(
            join(themesDir, 'midnight.json'),
            JSON.stringify({ colors: { primary: '#123456' }, mode: 'dark' }),
        );
        const reloaded = await client.request('customThemesReload');
        expect(reloaded.themes).toHaveLength(1);

        // 3. Cover Art Cache
        const server = http.createServer((_req, res) => {
            res.writeHead(200, { 'Content-Type': 'image/png' });
            res.end(TINY_PNG);
        });
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        try {
            await client.request('coverArtConfigure', {
                cacheDir: join(dir, 'covers'),
                ignoreSsl: false,
            });
            const cover = await client.request('coverArtGet', {
                cacheKey: 'int:1',
                targetUrl: `http://127.0.0.1:${port}/cover.png`,
            });
            expect(cover.status).toBe(200);
            expect(cover.contentType).toBe('image/png');
            expect(Buffer.from(cover.dataBase64!, 'base64')).toEqual(TINY_PNG);
        } finally {
            server.close();
        }

        // 4. Tag Editor
        const wavPath = join(dir, 'sample.wav');
        writeFileSync(wavPath, makeMinimalWav());
        const writeRes = (
            await client.request('tagEditorWriteBatch', {
                artworkOp: null,
                edits: { artist: 'Rust Artist', title: 'Rust Title' },
                filePaths: [wavPath],
                removed: [],
            })
        ).data as { success: boolean };
        expect(writeRes.success).toBe(true);

        const readRes = (await client.request('tagEditorReadBatch', { filePaths: [wavPath] }))
            .data as { success: boolean; tagSummary: Record<string, unknown> };
        expect(readRes.success).toBe(true);
        expect(readRes.tagSummary.title).toBe('Rust Title');
        expect(readRes.tagSummary.artist).toBe('Rust Artist');

        // 5. Japanese Lyrics (Lindera on Windows/Linux, CFStringTokenizer on macOS)
        const furigana = await client.request('japaneseLyrics', {
            op: 'convertFurigana',
            text: '君の名は',
        });
        expect(furigana.supported).toBe(true);
        expect(String(furigana.result)).toContain('<ruby>');

        // 6. Remote HTTP/WS server
        const remoteDir = join(dir, 'remote');
        await client.request('remoteConfigure', {
            enabled: true,
            ignoreSsl: false,
            password: 'pw',
            port: 0,
            staticDir: remoteDir,
            username: 'user',
        });
        await client.request('remoteShutdown', { closeCode: 4000 });
        expect(events.some((e) => e.type === 'customCssUpdated')).toBe(true);
    });

    it('handles local music library register, scan, query, playlist, queue, and delete over IPC', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'hibiki-local-lib-int-'));
        tempDirs.push(dir);
        const musicDir = join(dir, 'music');
        mkdirSync(musicDir, { recursive: true });
        writeFileSync(join(musicDir, '01 - Test Track.wav'), makeMinimalWav());
        writeFileSync(join(musicDir, '01 - Test Track.lrc'), '[00:00.00]Hello local lyrics\n');
        writeFileSync(join(musicDir, 'cover.png'), TINY_PNG);

        const client = await BackendClient.start(executable, () => {});
        clients.push(client);
        await client.request('storeOpen', { path: join(dir, 'store.sqlite3') });

        const libraryId = 'local-int-1';
        await client.request('localLibraryRegister', {
            folders: [musicDir],
            libraryId,
            name: 'Local Integration',
        });
        await client.request('localLibraryScan', { full: false, libraryId });

        let status = { count: 0, folderCount: 0, scanning: true };
        for (let i = 0; i < 60; i += 1) {
            status = (await client.request('localLibraryScanStatus', { libraryId })).data as {
                count: number;
                folderCount: number;
                scanning: boolean;
            };
            if (!status.scanning && status.count >= 1) break;
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        expect(status.scanning).toBe(false);
        expect(status.count).toBe(1);

        const albums = (
            await client.request('localLibraryQuery', {
                action: 'getAlbums',
                libraryId,
                startIndex: 0,
            })
        ).data as { items: Array<{ coverId: null | string; id: string }>; totalRecordCount: number };
        expect(albums.totalRecordCount).toBe(1);
        expect(albums.items[0].coverId).toBeTruthy();

        const songs = (
            await client.request('localLibraryQuery', {
                action: 'getSongs',
                libraryId,
                startIndex: 0,
            })
        ).data as { items: Array<{ id: string }>; totalRecordCount: number };
        expect(songs.totalRecordCount).toBe(1);
        const songId = songs.items[0].id;

        const stream = (
            await client.request('localLibraryQuery', {
                action: 'getStreamUrl',
                id: songId,
                libraryId,
            })
        ).data as { url: string };
        expect(stream.url.startsWith('file://')).toBe(true);

        const lyrics = (
            await client.request('localLibraryQuery', {
                action: 'getLyrics',
                libraryId,
                songId,
            })
        ).data as { lyrics: null | string };
        expect(lyrics.lyrics).toContain('Hello local lyrics');

        const playlistId = 'pl-int-1';
        await client.request('localLibraryQuery', {
            action: 'createPlaylist',
            id: playlistId,
            libraryId,
            name: 'Int Mix',
            public: false,
            songIds: [songId],
        });
        const detail = (
            await client.request('localLibraryQuery', {
                action: 'getPlaylistDetail',
                id: playlistId,
                libraryId,
            })
        ).data as { name: string; songs: Array<{ id: string }> };
        expect(detail.name).toBe('Int Mix');
        expect(detail.songs.map((s) => s.id)).toEqual([songId]);
        await client.request('localLibraryQuery', {
            action: 'deletePlaylist',
            id: playlistId,
            libraryId,
        });

        await client.request('localLibraryQuery', {
            action: 'savePlayQueue',
            currentIndex: 0,
            libraryId,
            positionMs: 1200,
            trackIds: [songId],
        });
        const queue = (
            await client.request('localLibraryQuery', {
                action: 'getPlayQueue',
                libraryId,
            })
        ).data as { currentIndex: number; positionMs: number; songs: Array<{ id: string }> };
        expect(queue.currentIndex).toBe(0);
        expect(queue.positionMs).toBe(1200);
        expect(queue.songs.map((s) => s.id)).toEqual([songId]);

        await client.request('localLibraryDelete', { libraryId });
    }, 20000);
});
