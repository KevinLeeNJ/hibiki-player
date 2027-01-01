import { beforeEach, describe, expect, it, vi } from 'vitest';

import { controller } from '/@/renderer/api/controller';
import { LibraryItem, ServerType } from '/@/shared/types/domain-types';

const { getServerById, invalidate, local, remote } = vi.hoisted(() => ({
    getServerById: vi.fn(),
    invalidate: vi.fn(),
    local: { createFavorite: vi.fn() },
    remote: { createFavorite: vi.fn(), getDownloadUrl: vi.fn(), getSimilarSongs: vi.fn() },
}));

vi.mock('/@/renderer/api/jellyfin/jellyfin-controller', () => ({ JellyfinController: remote }));
vi.mock('/@/renderer/api/local/local-controller', () => ({ LocalController: local }));
vi.mock('/@/renderer/api/navidrome/navidrome-controller', () => ({ NavidromeController: {} }));
vi.mock('/@/renderer/api/subsonic/subsonic-controller', () => ({ SubsonicController: {} }));
vi.mock('/@/renderer/features/cache/server-cache-service', () => ({
    invalidateServerCacheCategories: invalidate,
    registerServerCacheProbe: vi.fn(),
}));
vi.mock('/@/renderer/store', () => ({
    getServerById,
    useSettingsStore: {
        getState: () => ({ general: { pathReplace: '/old', pathReplaceWith: '/new' } }),
    },
}));
vi.mock('/@/renderer/platform/tauri-http-proxy', () => ({}));
vi.mock('/@/renderer/utils/logger', () => ({ logger: { debug: vi.fn(), error: vi.fn() } }));
vi.mock('/@/shared/components/toast/toast', () => ({ toast: {} }));
vi.mock('/@/i18n/i18n', () => ({ default: { t: (key: string) => key } }));

const server = { id: 's', musicFolderId: ['a', 'b'], type: ServerType.JELLYFIN };
const apiClientProps = { serverId: server.id, signal: new AbortController().signal };
const favorite = { apiClientProps, query: { id: ['track'], type: LibraryItem.SONG } };

describe('controller routing', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        getServerById.mockReturnValue(server);
    });

    it('keeps URLs synchronous and supplies server settings without modifying the request', () => {
        remote.getDownloadUrl.mockReturnValue('url');
        const args = { apiClientProps, context: { custom: true }, query: { id: 'track' } };
        expect(controller.getDownloadUrl(args)).toBe('url');
        expect(remote.getDownloadUrl).toHaveBeenCalledWith({
            apiClientProps: { ...apiClientProps, server },
            context: { custom: true, pathReplace: '/old', pathReplaceWith: '/new' },
            query: args.query,
        });
        expect(args.context).toEqual({ custom: true });
        expect(apiClientProps).not.toHaveProperty('server');
    });

    it('applies server folder defaults only to queries without explicit folders', async () => {
        await controller.getSimilarSongs({ apiClientProps, query: { songId: 'x' } });
        await controller.getSimilarSongs({
            apiClientProps,
            query: { musicFolderId: 'c', songId: 'x' },
        });
        expect(remote.getSimilarSongs.mock.calls.map(([args]) => args.query.musicFolderId)).toEqual(
            [['a', 'b'], 'c'],
        );
    });

    it('invalidates remote detail caches only after successful writes', async () => {
        remote.createFavorite
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce(true);
        await expect(controller.createFavorite(favorite)).rejects.toThrow('offline');
        expect(invalidate).not.toHaveBeenCalled();
        await expect(controller.createFavorite(favorite)).resolves.toBe(true);
        expect(invalidate).toHaveBeenCalledWith(server.id, [
            'album_detail',
            'artist_detail',
            'song_detail',
        ]);
        getServerById.mockReturnValue({ ...server, type: ServerType.LOCAL });
        await controller.createFavorite(favorite);
        expect(local.createFavorite).toHaveBeenCalledOnce();
        expect(invalidate).toHaveBeenCalledOnce();
    });

    it('reports missing servers synchronously except for nullable lookups', async () => {
        getServerById.mockReturnValue(null);
        expect(() => controller.createFavorite(favorite)).toThrow(
            'error.apiRouteError: createFavorite',
        );
        expect(controller.getImageUrl({ apiClientProps })).toBeNull();
        await expect(controller.getAlbumArtistInfo({ apiClientProps })).resolves.toBeNull();
    });
});
