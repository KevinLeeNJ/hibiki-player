import type { ServerListItem, Song } from '/@/shared/types/domain-types';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    analyzeRemoteTracks: vi.fn(),
    deviceId: 'dev-123',
    enabled: true,
    getSongList: vi.fn(),
}));

vi.mock('/@/renderer/api', () => ({
    api: {
        controller: {
            getSongList: mocks.getSongList,
        },
    },
}));

vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        hostBridge: {
            recommendation: {
                analyzeRemoteTracks: mocks.analyzeRemoteTracks,
            },
        },
    }),
}));

vi.mock('/@/renderer/store/auth.store', () => ({
    useAuthStore: {
        getState: () => ({
            deviceId: mocks.deviceId,
        }),
    },
}));

vi.mock('/@/renderer/store/settings.store', () => ({
    useSettingsStore: {
        getState: () => ({
            localRecommendation: {
                enabled: mocks.enabled,
            },
        }),
    },
}));

import {
    analyzeRemoteTrackOpportunistic,
    buildRemoteTrackClipInput,
    resetSubmittedRemoteTracksForTest,
    startRemoteLibraryAnalysis,
} from '/@/renderer/features/recommendation/remote-clap-analyzer';
import { LibraryItem, ServerType } from '/@/shared/types/domain-types';

function makeServer(type: ServerType, overrides: Partial<ServerListItem> = {}): ServerListItem {
    return {
        credential: type === ServerType.JELLYFIN ? 'jf-token' : 'u=alice&t=hash&s=salt',
        id: `srv-${type}`,
        name: `Server ${type}`,
        type,
        url: 'https://music.example.com',
        userId: 'user-1',
        username: 'alice',
        ...overrides,
    } as ServerListItem;
}

function makeSong(id: string, serverType: ServerType, overrides: Partial<Song> = {}): Song {
    return {
        _itemType: LibraryItem.SONG,
        _serverId: `srv-${serverType}`,
        _serverType: serverType,
        album: 'Album',
        albumId: 'al-1',
        artistName: 'Artist',
        artists: [{ id: 'ar-1', name: 'Artist' }],
        duration: 200_000,
        genres: [{ id: 'g1', name: 'Electronic' }],
        id,
        name: `Song ${id}`,
        releaseYear: 2024,
        size: 8_000_000,
        ...overrides,
    } as unknown as Song;
}

describe('remote-clap-analyzer', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        resetSubmittedRemoteTracksForTest();
        mocks.enabled = true;
        mocks.deviceId = 'dev-123';
        mocks.analyzeRemoteTracks.mockResolvedValue({ ok: true, queued: 1 });
    });

    it('builds two 64kbps MP3 clip URLs and raw fallback URL for Navidrome/Subsonic tracks >= 25s', () => {
        const server = makeServer(ServerType.NAVIDROME);
        const song = makeSong('s1', ServerType.NAVIDROME, { duration: 200_000, size: 5_000_000 });

        const input = buildRemoteTrackClipInput(server, song);
        expect(input).not.toBeNull();
        expect(input?.trackId).toBe('s1');
        expect(input?.fingerprint).toBe('s1:200000:5000000');
        expect(input?.clipUrls).toHaveLength(2);
        expect(input?.clipUrls[0]).toContain('/rest/stream.view?id=s1&v=1.13.0&c=Hibiki&');
        expect(input?.clipUrls[0]).toContain('u=alice&t=hash&s=salt');
        expect(input?.clipUrls[0]).toContain('&format=mp3&maxBitRate=64&timeOffset=60');
        expect(input?.clipUrls[1]).toContain('&format=mp3&maxBitRate=64&timeOffset=130');
        expect(input?.fallbackStreamUrl).toContain('&format=raw');
        expect(input?.fallbackStreamUrl).not.toContain('timeOffset=');
    });

    it('uses a single clip starting at 0 for short tracks (< 25s)', () => {
        const server = makeServer(ServerType.SUBSONIC);
        const song = makeSong('short-1', ServerType.SUBSONIC, { duration: 20_000 });

        const input = buildRemoteTrackClipInput(server, song);
        expect(input?.clipUrls).toHaveLength(1);
        expect(input?.clipUrls[0]).toContain('&format=mp3&maxBitRate=64');
        expect(input?.clipUrls[0]).not.toContain('timeOffset=');
    });

    it('builds 64kbps MP3 universal transcode clip URLs and download fallback for Jellyfin', () => {
        const server = makeServer(ServerType.JELLYFIN);
        const song = makeSong('jf-1', ServerType.JELLYFIN, { duration: 100_000, size: 4_000_000 });

        const input = buildRemoteTrackClipInput(server, song);
        expect(input).not.toBeNull();
        expect(input?.clipUrls).toHaveLength(2);
        expect(input?.clipUrls[0]).toContain('/audio/jf-1/universal');
        expect(input?.clipUrls[0]).toContain('audioCodec=mp3');
        expect(input?.clipUrls[0]).toContain('maxStreamingBitrate=64000');
        expect(input?.clipUrls[0]).toContain(`startTimeTicks=${30 * 10_000_000}`);
        expect(input?.clipUrls[1]).toContain(`startTimeTicks=${65 * 10_000_000}`);
        expect(input?.fallbackStreamUrl).toBe(
            'https://music.example.com/Items/jf-1/Download?apiKey=jf-token&playSessionId=dev-123',
        );
    });

    it('returns null for local servers and online streaming songs', () => {
        const localServer = makeServer(ServerType.LOCAL);
        const navServer = makeServer(ServerType.NAVIDROME);
        expect(buildRemoteTrackClipInput(localServer, makeSong('l1', ServerType.LOCAL))).toBeNull();
        expect(
            buildRemoteTrackClipInput(
                navServer,
                makeSong('online:wy:123', ServerType.NAVIDROME, {
                    _serverId: 'online:wy',
                }),
            ),
        ).toBeNull();
    });

    it('submits opportunistic single-track analysis once per session when enabled', async () => {
        const server = makeServer(ServerType.NAVIDROME);
        const song = makeSong('s1', ServerType.NAVIDROME);

        mocks.enabled = false;
        await analyzeRemoteTrackOpportunistic(server, song);
        expect(mocks.analyzeRemoteTracks).not.toHaveBeenCalled();

        mocks.enabled = true;
        await analyzeRemoteTrackOpportunistic(server, song);
        await analyzeRemoteTrackOpportunistic(server, song);
        expect(mocks.analyzeRemoteTracks).toHaveBeenCalledTimes(1);
        expect(mocks.analyzeRemoteTracks).toHaveBeenCalledWith(
            expect.objectContaining({
                libraryId: server.id,
                mode: 'single',
                tracks: [expect.objectContaining({ trackId: 's1' })],
            }),
        );
    });

    it('paginates cloud library songs and submits batch analysis', async () => {
        const server = makeServer(ServerType.NAVIDROME);
        const page1 = Array.from({ length: 500 }, (_, i) =>
            makeSong(`s-${i}`, ServerType.NAVIDROME),
        );
        const page2 = [makeSong('s-500', ServerType.NAVIDROME)];
        mocks.getSongList
            .mockResolvedValueOnce({ items: page1, startIndex: 0, totalRecordCount: 501 })
            .mockResolvedValueOnce({ items: page2, startIndex: 500, totalRecordCount: 501 });
        mocks.analyzeRemoteTracks.mockResolvedValue({ ok: true, queued: 501 });

        const res = await startRemoteLibraryAnalysis(server, { clearFirst: true });
        expect(res).toEqual({ ok: true, queued: 501 });
        expect(mocks.getSongList).toHaveBeenCalledTimes(2);
        expect(mocks.analyzeRemoteTracks).toHaveBeenCalledWith(
            expect.objectContaining({
                clearFirst: true,
                libraryId: server.id,
                mode: 'batch',
            }),
        );
        expect(mocks.analyzeRemoteTracks.mock.calls[0][0].tracks).toHaveLength(501);
    });
});
