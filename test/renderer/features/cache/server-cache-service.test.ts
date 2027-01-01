// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    clearAudioFeatures: vi.fn().mockResolvedValue(undefined),
    get: vi.fn(),
    getServerLyrics: vi.fn(),
    invalidate: vi.fn().mockResolvedValue(1),
    invalidateQueries: vi.fn().mockResolvedValue(undefined),
    passwordRemove: vi.fn().mockResolvedValue(undefined),
    purgeServer: vi.fn().mockResolvedValue(undefined),
    put: vi.fn().mockResolvedValue(undefined),
    putServerLyrics: vi.fn().mockResolvedValue(undefined),
    reconcileEntities: vi.fn().mockResolvedValue(undefined),
    removeQueries: vi.fn(),
    serverType: 'navidrome',
    syncWatermark: vi.fn(),
}));

vi.mock('/@/renderer/features/player/audio-player/audio-features', () => ({
    clearAudioFeatures: mocks.clearAudioFeatures,
}));
vi.mock('/@/renderer/lib/react-query', () => ({
    queryClient: {
        invalidateQueries: mocks.invalidateQueries,
        removeQueries: mocks.removeQueries,
    },
}));
vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        hostBridge: {
            serverCache: {
                clear: vi.fn(),
                get: mocks.get,
                getServerLyrics: mocks.getServerLyrics,
                invalidate: mocks.invalidate,
                purgeServer: mocks.purgeServer,
                put: mocks.put,
                putServerLyrics: mocks.putServerLyrics,
                reconcileEntities: mocks.reconcileEntities,
                syncWatermark: mocks.syncWatermark,
            },
        },
        localSettings: {
            passwordRemove: mocks.passwordRemove,
        },
    }),
}));
vi.mock('/@/renderer/store', () => ({
    getServerById: (id: string) => ({ id, type: mocks.serverType, username: 'alice' }),
}));

import {
    ensureServerWatermarkSynced,
    getCachedServerLyrics,
    invalidateServerCacheCategories,
    purgeDeletedServerData,
    putCachedServerLyrics,
    reconcileServerEntities,
    registerServerCacheProbe,
    resetServerCacheServiceForTests,
    withServerEntityCache,
} from '/@/renderer/features/cache/server-cache-service';
import { getSongRevision } from '/@/renderer/features/cache/song-revision';
import { buildWaveformCacheKey } from '/@/renderer/features/player/audio-player/waveform-cache';
import { ServerType } from '/@/shared/types/domain-types';

describe('server-cache-service', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.serverType = ServerType.NAVIDROME;
        resetServerCacheServiceForTests();
    });

    it('syncs server watermark and invalidates React Query only when watermark changes', async () => {
        const getScanStatus = vi.fn().mockResolvedValue({
            count: 100,
            folderCount: 1,
            lastScan: '2026-12-20T10:00:00Z',
            scanning: false,
        });
        const getAlbumList = vi.fn();
        registerServerCacheProbe({ getAlbumList, getScanStatus });
        mocks.syncWatermark.mockResolvedValue({
            changed: true,
            generation: 2,
            watermark: 'scan:1',
        });

        const changed = await ensureServerWatermarkSynced('srv-1', true);
        expect(changed).toBe(true);
        expect(mocks.syncWatermark).toHaveBeenCalledWith(
            'srv-1',
            'scan:2026-12-20T10:00:00Z:100:1',
        );
        expect(mocks.invalidateQueries).toHaveBeenCalledTimes(1);

        // Falls back to newest album when scan status errors (e.g. Jellyfin 403).
        getScanStatus.mockRejectedValueOnce(new Error('403 Forbidden'));
        getAlbumList.mockResolvedValueOnce({
            items: [{ createdAt: '2026-12-20T11:00:00Z', id: 'al-9' }],
            totalRecordCount: 42,
        });
        mocks.syncWatermark.mockResolvedValueOnce({
            changed: false,
            generation: 2,
            watermark: 'album:42:al-9',
        });
        const changedFallback = await ensureServerWatermarkSynced('srv-1', true);
        expect(changedFallback).toBe(false);
        expect(mocks.syncWatermark).toHaveBeenLastCalledWith(
            'srv-1',
            'album:42:al-9:2026-12-20T11:00:00Z',
        );
    });

    it('returns SQLite hit without fetching, persists misses, and falls back to stale on network error', async () => {
        mocks.get.mockResolvedValueOnce({
            category: 'album_detail',
            entityId: 'al-1',
            expiresAt: 9999999999999,
            fetchedAt: 100,
            generation: 1,
            isStale: false,
            payloadJson: JSON.stringify({ id: 'al-1', name: 'Cached' }),
        });
        const fetcher = vi.fn().mockResolvedValue({ id: 'al-1', name: 'Fresh' });
        const hit = await withServerEntityCache(
            'srv-1',
            'album_detail',
            'album_detail:al-1',
            'al-1',
            fetcher,
        );
        expect(hit).toEqual({ id: 'al-1', name: 'Cached' });
        expect(fetcher).not.toHaveBeenCalled();

        // Miss -> fetches & persists
        mocks.get.mockResolvedValueOnce(null);
        const miss = await withServerEntityCache(
            'srv-1',
            'album_detail',
            'album_detail:al-2',
            'al-2',
            fetcher,
        );
        expect(miss).toEqual({ id: 'al-1', name: 'Fresh' });
        expect(fetcher).toHaveBeenCalledTimes(1);
        expect(mocks.put).toHaveBeenCalledTimes(1);

        // Network error -> falls back to stale row
        mocks.get.mockResolvedValueOnce(null).mockResolvedValueOnce({
            category: 'album_detail',
            entityId: 'al-3',
            expiresAt: 1,
            fetchedAt: 1,
            generation: 1,
            isStale: true,
            payloadJson: JSON.stringify({ id: 'al-3', name: 'Stale' }),
        });
        const offlineFetcher = vi
            .fn()
            .mockRejectedValue({ code: 'ERR_NETWORK', message: 'Network Error' });
        const stale = await withServerEntityCache(
            'srv-1',
            'album_detail',
            'album_detail:al-3',
            'al-3',
            offlineFetcher,
        );
        expect(stale).toEqual({ id: 'al-3', name: 'Stale' });
    });

    it('invalidates categories, caches server lyrics by revision, and versions waveform keys', async () => {
        await invalidateServerCacheCategories('srv-1', ['song_detail'], 's-1');
        expect(mocks.invalidate).toHaveBeenCalledWith('srv-1', ['song_detail'], 's-1');

        const rev1 = getSongRevision({
            album: 'A',
            albumArtistName: 'AA',
            artistName: 'Artist1',
            duration: 180000,
            lyrics: '[00:01.00]a',
            name: 'Song',
            size: 1000,
            updatedAt: 't1',
        });
        const rev2 = getSongRevision({
            album: 'A',
            albumArtistName: 'AA',
            artistName: 'Artist1',
            duration: 180000,
            lyrics: '[00:01.00]b',
            name: 'Song',
            size: 1000,
            updatedAt: 't1',
        });
        const rev3 = getSongRevision({
            album: 'A',
            albumArtistName: 'AA',
            artistName: 'Artist2',
            duration: 180000,
            lyrics: '[00:01.00]a',
            name: 'Song',
            size: 1000,
            updatedAt: 't1',
        });
        expect(rev1).not.toBe(rev2);
        expect(rev1).not.toBe(rev3);

        await putCachedServerLyrics('srv-1', 'alice', 's-1', rev1, { lyrics: 'ok' });
        expect(mocks.putServerLyrics).toHaveBeenCalledTimes(1);

        mocks.getServerLyrics.mockResolvedValueOnce({
            expiresAt: 9999999999999,
            fetchedAt: 100,
            hasLyrics: true,
            payloadJson: JSON.stringify({ lyrics: 'ok' }),
        });
        const cachedLyrics = await getCachedServerLyrics('srv-1', 'alice', 's-1', rev1);
        expect(cachedLyrics).toEqual({ found: true, value: { lyrics: 'ok' } });

        reconcileServerEntities('srv-1', [{ entityId: 's-1', entityType: 'song', name: 'Song' }]);
        expect(mocks.reconcileEntities).toHaveBeenCalledWith('srv-1', [
            { entityId: 's-1', entityType: 'song', name: 'Song' },
        ]);

        const onActive = vi.fn();
        purgeDeletedServerData(
            { id: 'srv-1', name: 'Home NAS', type: ServerType.NAVIDROME },
            onActive,
        );
        expect(onActive).toHaveBeenCalledTimes(1);
        expect(mocks.removeQueries).toHaveBeenCalledTimes(1);
        expect(mocks.passwordRemove).toHaveBeenCalledWith('srv-1');
        expect(mocks.passwordRemove).toHaveBeenCalledWith('Home NAS');
        expect(mocks.clearAudioFeatures).toHaveBeenCalledWith('srv-1');
        expect(mocks.purgeServer).toHaveBeenCalledWith('srv-1', false);

        expect(buildWaveformCacheKey('srv-1', 's-1', 'size:1000')).toBe('srv-1:s-1:size:1000');
        expect(buildWaveformCacheKey('srv-1', 's-1')).toBe('srv-1:s-1');
    });
});
