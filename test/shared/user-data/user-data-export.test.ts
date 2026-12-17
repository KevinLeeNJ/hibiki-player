import { describe, expect, it } from 'vitest';

import { QueueSong, ServerListItemWithCredential, ServerType } from '/@/shared/types/domain-types';
import { PlayerRepeat, PlayerShuffle } from '/@/shared/types/types';
import {
    createUserDataExport,
    userDataExportSchema,
    UserDataSources,
} from '/@/shared/user-data/user-data-export';

const server: ServerListItemWithCredential = {
    credential: 'u=listener&s=SECRET&t=SECRET',
    id: 'server',
    name: 'Home',
    ndCredential: 'SECRET',
    remoteUrl: 'https://music.example/?apiKey=SECRET',
    savePassword: true,
    type: ServerType.NAVIDROME,
    url: 'https://listener:SECRET@music.example/base/',
    userId: 'user',
    username: 'listener',
};
const song = {
    _serverId: 'server',
    _serverType: ServerType.NAVIDROME,
    _uniqueId: 'q1',
    album: 'Album',
    albumArtistName: 'Artist',
    albumId: 'album',
    artistName: 'Artist',
    artists: [{ id: 'artist', imageUrl: 'https://music.example/?t=SECRET', name: 'Artist' }],
    duration: 1000,
    id: 'song',
    imageUrl: 'https://music.example/rest/getCoverArt.view?t=SECRET',
    name: '夜曲 👩‍👩‍👧',
    size: 5,
    trackNumber: 1,
} as unknown as QueueSong;
const sources = (): UserDataSources => ({
    appVersion: '0.1.0',
    currentServerId: 'server',
    exportedAt: new Date('2026-11-24T00:00:00Z'),
    lyricsBindings: [
        {
            binding: { offsetMs: -20, selection: null },
            scope: {
                accountId: 'listener',
                mediaVersion: 'size:5',
                serverId: 'server',
                songId: 'song',
            },
        },
    ],
    player: { index: 0, repeat: PlayerRepeat.ALL, shuffle: PlayerShuffle.NONE },
    queue: { default: ['q1', 'missing'], priority: [], shuffled: [], songs: { q1: song } },
    servers: [server],
    settings: {
        general: { lastfmApiKey: 'SECRET', theme: 'defaultDark' },
        lyrics: { fetch: true, translationApiKey: 'SECRET' },
        playback: { mpvExtraParameters: ['--http-header-fields=Authorization: SECRET'] },
        remote: { enabled: true, password: 'SECRET', port: 4333, username: 'feishin' },
        version: 36,
    } as UserDataSources['settings'],
});

describe('user data export', () => {
    it('contains no credential from servers, settings, artwork or queue entries', () => {
        expect(JSON.stringify(createUserDataExport(sources()))).not.toContain('SECRET');
    });

    it('keeps servers, queue order, settings and bindings needed to sign in and continue', () => {
        const data = createUserDataExport(sources());
        expect(data).toMatchObject({
            format: 'hibiki-user-data',
            formatVersion: 1,
            lyricsBindings: sources().lyricsBindings,
            queue: { default: ['q1', 'missing'], index: 0, repeat: PlayerRepeat.ALL },
            servers: [{ isCurrent: true, url: 'https://music.example/base', username: 'listener' }],
            settings: {
                values: {
                    general: { theme: 'defaultDark' },
                    remote: { enabled: true, port: 4333 },
                },
                version: 36,
            },
        });
        expect(data.queue.songs).toHaveLength(1);
        expect(data.queue.songs[0].name).toBe(song.name);
    });

    it('round-trips through JSON and rejects other versions or added fields', () => {
        const data = JSON.parse(JSON.stringify(createUserDataExport(sources())));
        expect(userDataExportSchema.parse(data)).toEqual(data);
        for (const invalid of [
            { ...data, formatVersion: 2 },
            { ...data, credential: 'x' },
            { ...data, servers: [{ ...data.servers[0], credential: 'x' }] },
        ]) {
            expect(userDataExportSchema.safeParse(invalid).success).toBe(false);
        }
    });

    it('drops an unparseable server address instead of exporting it verbatim', () => {
        const data = createUserDataExport({
            ...sources(),
            servers: [{ ...server, url: 'listener:SECRET@' }],
        });
        expect(JSON.stringify(data)).not.toContain('SECRET');
    });
});
