import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startMockSubsonicServer } from '../../../scripts/parity/mock-subsonic-server.mjs';

describe('mock-subsonic-server stateful CRUD & E2E driver scenarios', () => {
    let server: Awaited<ReturnType<typeof startMockSubsonicServer>>;

    beforeAll(async () => {
        server = await startMockSubsonicServer();
    });

    afterAll(async () => {
        await server.close();
    });

    async function callRest(endpoint: string, query = '') {
        const sep = query ? `?${query}` : '';
        const res = await fetch(`${server.url}/rest/${endpoint}.view${sep}`);
        expect(res.status).toBe(200);
        const json = (await res.json()) as { 'subsonic-response': Record<string, any> };
        return json['subsonic-response'];
    }

    it('supports stateful star/unstar and setRating with audit stats', async () => {
        const starred0 = await callRest('getStarred2');
        expect(starred0.starred2.song.map((s: any) => s.id)).toContain('sg-1');

        await callRest('unstar', 'id=sg-1');
        const starred1 = await callRest('getStarred2');
        expect(starred1.starred2.song.map((s: any) => s.id)).not.toContain('sg-1');

        await callRest('star', 'id=sg-1');
        await callRest('setRating', 'id=sg-1&rating=4');
        const song = await callRest('getSong', 'id=sg-1');
        expect(song.song.starred).toBeTruthy();
        expect(song.song.userRating).toBe(4);

        const statsRes = await fetch(`${server.url}/__mock_stats`);
        const stats = (await statsRes.json()) as { counts: Record<string, number> };
        expect(stats.counts.unstar).toBeGreaterThanOrEqual(1);
        expect(stats.counts.star).toBeGreaterThanOrEqual(1);
        expect(stats.counts.setRating).toBeGreaterThanOrEqual(1);
    });

    it('supports full playlist create, add track, update, remove track, and delete', async () => {
        const created = await callRest('createPlaylist', 'name=Test+PL&comment=Hello');
        const plId = created.playlist.id as string;
        expect(plId).toBeTruthy();
        expect(created.playlist.name).toBe('Test PL');

        await callRest('updatePlaylist', `playlistId=${plId}&songIdToAdd=sg-4&name=Renamed+PL`);
        const fetched = await callRest('getPlaylist', `id=${plId}`);
        expect(fetched.playlist.name).toBe('Renamed PL');
        expect(fetched.playlist.entry.map((s: any) => s.id)).toEqual(['sg-4']);

        await callRest('updatePlaylist', `playlistId=${plId}&songIndexToRemove=0`);
        const emptied = await callRest('getPlaylist', `id=${plId}`);
        expect(emptied.playlist.entry).toHaveLength(0);

        await callRest('deletePlaylist', `id=${plId}`);
        const list = await callRest('getPlaylists');
        expect(list.playlists.playlist.map((p: any) => p.id)).not.toContain(plId);
    });

    it('supports stateful play queue save and restore by index', async () => {
        await callRest('savePlayQueueByIndex', 'id=sg-1&id=sg-2&currentIndex=1&position=5000');
        const restored = await callRest('getPlayQueueByIndex');
        expect(restored.playQueueByIndex.currentIndex).toBe(1);
        expect(restored.playQueueByIndex.position).toBe(5000);
        expect(restored.playQueueByIndex.entry.map((s: any) => s.id)).toEqual(['sg-1', 'sg-2']);
    });

    it('serves track-specific synced/unsynced lyrics, folders, and internet radio stations', async () => {
        const sg1Lyrics = await callRest('getLyricsBySongId', 'id=sg-1');
        expect(sg1Lyrics.lyricsList.structuredLyrics).toHaveLength(2);
        expect(sg1Lyrics.lyricsList.structuredLyrics[0].synced).toBe(true);

        const sg3Lyrics = await callRest('getLyricsBySongId', 'id=sg-3');
        expect(sg3Lyrics.lyricsList.structuredLyrics[0].synced).toBe(false);

        const indexes = await callRest('getIndexes');
        expect(indexes.indexes.index.length).toBeGreaterThanOrEqual(2);

        const radio = await callRest('getInternetRadioStations');
        expect(radio.internetRadioStations.internetRadioStation[0].name).toBe('Hibiki Mock Radio');
        expect(radio.internetRadioStations.internetRadioStation[0].streamUrl).toContain(server.url);
    });

    it('contains ordered E2E scenario modules that form valid JavaScript', () => {
        const dir = path.resolve(process.cwd(), 'scripts/parity/e2e-scenarios');
        const files = fs
            .readdirSync(dir)
            .filter((f) => f.endsWith('.js'))
            .sort();
        expect(files).toEqual([
            '00-helpers.js',
            '01-auth-and-library.js',
            '02-playback-and-queue.js',
            '03-favorites-playlists.js',
            '04-fullscreen-lyrics-visualizer.js',
            '05-settings-theme-native.js',
            '06-local-library.js',
            '99-main.js',
        ]);
        const bundled = files.map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n\n');
        // Verify syntax compiles cleanly with new Function
        expect(() => new Function('CONFIG', 'E2E', bundled)).not.toThrow();
    });
});
