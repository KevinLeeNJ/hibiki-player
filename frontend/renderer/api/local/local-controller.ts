import { nanoid } from 'nanoid/non-secure';

import {
    normalizeLocalAlbum,
    normalizeLocalArtist,
    normalizeLocalFolder,
    normalizeLocalGenre,
    normalizeLocalPlaylist,
    normalizeLocalSong,
    type RawLocalAlbum,
    type RawLocalArtist,
    type RawLocalFolderView,
    type RawLocalGenre,
    type RawLocalPlaylist,
    type RawLocalTrack,
} from './local-normalize';

import { useRadioStore } from '/@/renderer/features/radio/store/radio-store';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { parseLrc } from '/@/shared/lyrics';
import {
    ImageArgs,
    ImageRequest,
    InternalControllerEndpoint,
    LibraryItem,
} from '/@/shared/types/domain-types';
import { ServerFeature } from '/@/shared/types/features-types';
import { buildLocalLibraryCoverUrl } from '/@/shared/utils/cover-cache-url';

interface LocalPage<T> {
    items: T[];
    startIndex: number;
    totalRecordCount: number;
}

const getBridge = () => {
    const localLibrary = getDesktopBridge()?.hostBridge?.localLibrary;
    if (!localLibrary) {
        throw new Error('Local music library requires desktop runtime');
    }
    return localLibrary;
};

const toArray = (value?: string | string[]): string[] => {
    if (!value) return [];
    return Array.isArray(value) ? value.filter(Boolean) : [value];
};

const pageParams = (query: Record<string, any>) => ({
    albumIds: toArray(query.albumIds),
    artistIds: toArray(query.artistIds ?? query.albumArtistIds),
    favorite: query.favorite,
    genreIds: toArray(query.genreIds),
    limit: query.limit && query.limit > 0 ? query.limit : undefined,
    maxYear: query.maxYear,
    minYear: query.minYear,
    musicFolderIds: toArray(query.musicFolderId),
    searchTerm: query.searchTerm,
    sortBy: query.sortBy,
    sortOrder: query.sortOrder,
    startIndex: query.startIndex ?? 0,
});

const getLocalImageRequest = (args: ImageArgs): ImageRequest | null => {
    const coverId = args.query.id;
    if (!coverId) {
        return null;
    }
    const runtime = getDesktopBridge()?.runtimeInfo;
    return {
        assetKey: `local:${coverId}`,
        cacheKey: `local:${coverId}`,
        url: buildLocalLibraryCoverUrl(coverId, runtime),
    };
};

const toItemTypeKey = (type: LibraryItem): string => {
    switch (type) {
        case LibraryItem.ALBUM:
            return 'album';
        case LibraryItem.ALBUM_ARTIST:
            return 'albumArtist';
        case LibraryItem.ARTIST:
            return 'artist';
        default:
            return 'song';
    }
};

export const LocalController: InternalControllerEndpoint = {
    addToPlaylist: async ({ apiClientProps, body, query }) => {
        await getBridge().query(apiClientProps.serverId, 'addToPlaylist', {
            id: query.id,
            songIds: body.songId ?? [],
        });
        return null;
    },
    authenticate: async () => ({
        credential: 'local',
        isAdmin: true,
        userId: 'local',
        username: 'local',
    }),
    createFavorite: async ({ apiClientProps, query }) => {
        await getBridge().query(apiClientProps.serverId, 'setFavorite', {
            favorite: true,
            ids: query.id ?? [],
            itemType: toItemTypeKey(query.type),
        });
        return null;
    },
    createInternetRadioStation: async ({ apiClientProps, body }) => {
        useRadioStore.getState().actions.createStation(apiClientProps.serverId, {
            homepageUrl: body.homepageUrl || null,
            name: body.name,
            streamUrl: body.streamUrl,
        });
        return null;
    },
    createPlaylist: async ({ apiClientProps, body }) => {
        const id = nanoid();
        await getBridge().query(apiClientProps.serverId, 'createPlaylist', {
            comment: body.comment,
            id,
            name: body.name,
            public: body.public ?? false,
            songIds: [],
        });
        return { id, name: body.name };
    },
    deleteFavorite: async ({ apiClientProps, query }) => {
        await getBridge().query(apiClientProps.serverId, 'setFavorite', {
            favorite: false,
            ids: query.id ?? [],
            itemType: toItemTypeKey(query.type),
        });
        return null;
    },
    deleteInternetRadioStation: async ({ apiClientProps, query }) => {
        useRadioStore.getState().actions.deleteStation(apiClientProps.serverId, query.id);
        return null;
    },
    deletePlaylist: async ({ apiClientProps, query }) => {
        await getBridge().query(apiClientProps.serverId, 'deletePlaylist', { id: query.id });
        return null;
    },
    getAlbumArtistDetail: async ({ apiClientProps, query }) => {
        const raw = await getBridge().query<null | (RawLocalArtist & { albums: RawLocalAlbum[] })>(
            apiClientProps.serverId,
            'getArtistDetail',
            { id: query.id },
        );
        if (!raw) throw new Error('Artist not found');
        return {
            ...normalizeLocalArtist(raw, apiClientProps.serverId, LibraryItem.ALBUM_ARTIST),
            albums: raw.albums.map((a) => normalizeLocalAlbum(a, apiClientProps.serverId)),
        };
    },
    getAlbumArtistInfo: async () => null,
    getAlbumArtistList: async ({ apiClientProps, query }) => {
        const page = await getBridge().query<LocalPage<RawLocalArtist>>(
            apiClientProps.serverId,
            'getAlbumArtists',
            pageParams(query),
        );
        return {
            items: page.items.map((a) =>
                normalizeLocalArtist(a, apiClientProps.serverId, LibraryItem.ALBUM_ARTIST),
            ),
            startIndex: page.startIndex,
            totalRecordCount: page.totalRecordCount,
        };
    },
    getAlbumArtistListCount: async ({ apiClientProps, query }) => {
        const page = await getBridge().query<LocalPage<RawLocalArtist>>(
            apiClientProps.serverId,
            'getAlbumArtists',
            { ...pageParams(query), limit: 1, startIndex: 0 },
        );
        return page.totalRecordCount;
    },
    getAlbumDetail: async ({ apiClientProps, query }) => {
        const raw = await getBridge().query<null | (RawLocalAlbum & { songs: RawLocalTrack[] })>(
            apiClientProps.serverId,
            'getAlbumDetail',
            { id: query.id },
        );
        if (!raw) throw new Error('Album not found');
        return {
            ...normalizeLocalAlbum(raw, apiClientProps.serverId),
            songs: raw.songs.map((s) => normalizeLocalSong(s, apiClientProps.serverId)),
        };
    },
    getAlbumInfo: async () => ({ imageUrl: null, notes: null }),
    getAlbumList: async ({ apiClientProps, query }) => {
        const page = await getBridge().query<LocalPage<RawLocalAlbum>>(
            apiClientProps.serverId,
            'getAlbums',
            pageParams(query),
        );
        return {
            items: page.items.map((a) => normalizeLocalAlbum(a, apiClientProps.serverId)),
            startIndex: page.startIndex,
            totalRecordCount: page.totalRecordCount,
        };
    },
    getAlbumListCount: async ({ apiClientProps, query }) => {
        const page = await getBridge().query<LocalPage<RawLocalAlbum>>(
            apiClientProps.serverId,
            'getAlbums',
            { ...pageParams(query), limit: 1, startIndex: 0 },
        );
        return page.totalRecordCount;
    },
    getAlbumRadio: async ({ apiClientProps, query }) => {
        const detail = await getBridge().query<null | (RawLocalAlbum & { songs: RawLocalTrack[] })>(
            apiClientProps.serverId,
            'getAlbumDetail',
            { id: query.albumId },
        );
        const seedId = detail?.songs?.[0]?.id;
        if (!seedId) return [];
        const res = await getBridge().query<{ items: RawLocalTrack[] }>(
            apiClientProps.serverId,
            'getSimilarSongs',
            { id: seedId, limit: query.count ?? 25 },
        );
        return res.items.map((s) => normalizeLocalSong(s, apiClientProps.serverId));
    },
    getArtistList: async ({ apiClientProps, query }) => {
        const page = await getBridge().query<LocalPage<RawLocalArtist>>(
            apiClientProps.serverId,
            'getArtists',
            pageParams(query),
        );
        return {
            items: page.items.map((a) =>
                normalizeLocalArtist(a, apiClientProps.serverId, LibraryItem.ALBUM_ARTIST),
            ),
            startIndex: page.startIndex,
            totalRecordCount: page.totalRecordCount,
        };
    },
    getArtistListCount: async ({ apiClientProps, query }) => {
        const page = await getBridge().query<LocalPage<RawLocalArtist>>(
            apiClientProps.serverId,
            'getArtists',
            { ...pageParams(query), limit: 1, startIndex: 0 },
        );
        return page.totalRecordCount;
    },
    getArtistRadio: async ({ apiClientProps, query }) => {
        const detail = await getBridge().query<
            null | (RawLocalArtist & { albums: RawLocalAlbum[] })
        >(apiClientProps.serverId, 'getArtistDetail', { id: query.artistId });
        if (!detail) return [];
        const res = await getBridge().query<{ items: RawLocalTrack[] }>(
            apiClientProps.serverId,
            'getTopSongs',
            { artist: detail.name, limit: query.count ?? 25 },
        );
        return res.items.map((s) => normalizeLocalSong(s, apiClientProps.serverId));
    },
    getDownloadUrl: () => '',
    getFavoriteSongs: async ({ apiClientProps, query }) => {
        const page = await getBridge().query<LocalPage<RawLocalTrack>>(
            apiClientProps.serverId,
            'getFavoriteSongs',
            pageParams(query),
        );
        return {
            items: page.items.map((s) => normalizeLocalSong(s, apiClientProps.serverId)),
            startIndex: page.startIndex,
            totalRecordCount: page.totalRecordCount,
        };
    },
    getFolder: async ({ apiClientProps, query }) => {
        const view = await getBridge().query<RawLocalFolderView>(
            apiClientProps.serverId,
            'getFolder',
            { id: query.id || '0', searchTerm: query.searchTerm },
        );
        return normalizeLocalFolder(view, apiClientProps.serverId);
    },
    getGenreList: async ({ apiClientProps, query }) => {
        const page = await getBridge().query<LocalPage<RawLocalGenre>>(
            apiClientProps.serverId,
            'getGenres',
            pageParams(query),
        );
        return {
            items: page.items.map((g) => normalizeLocalGenre(g, apiClientProps.serverId)),
            startIndex: page.startIndex,
            totalRecordCount: page.totalRecordCount,
        };
    },
    getImageRequest: getLocalImageRequest,
    getImageUrl: (args) => getLocalImageRequest(args)?.url ?? null,
    getInternetRadioStations: async ({ apiClientProps }) =>
        useRadioStore.getState().actions.getStations(apiClientProps.serverId),
    getLyrics: async ({ apiClientProps, query }) => {
        const res = await getBridge().query<{ lyrics: null | string }>(
            apiClientProps.serverId,
            'getLyrics',
            { songId: query.songId },
        );
        const raw = res?.lyrics?.trim();
        if (!raw) return '';
        const parsed = parseLrc(raw);
        return parsed.lines.length > 0 ? parsed.lines : raw;
    },
    getMusicFolderList: async ({ apiClientProps }) => {
        const res = await getBridge().query<{ items: Array<{ id: string; name: string }> }>(
            apiClientProps.serverId,
            'getMusicFolders',
        );
        return {
            items: res.items.map((f) => ({ id: f.id, name: f.name })),
            startIndex: 0,
            totalRecordCount: res.items.length,
        };
    },
    getPlaylistDetail: async ({ apiClientProps, query }) => {
        const raw = await getBridge().query<null | (RawLocalPlaylist & { songs: RawLocalTrack[] })>(
            apiClientProps.serverId,
            'getPlaylistDetail',
            { id: query.id },
        );
        if (!raw) throw new Error('Playlist not found');
        return normalizeLocalPlaylist(raw, apiClientProps.serverId);
    },
    getPlaylistList: async ({ apiClientProps, query }) => {
        const res = await getBridge().query<{
            items: RawLocalPlaylist[];
            totalRecordCount: number;
        }>(apiClientProps.serverId, 'getPlaylists');
        const items = res.items.map((p) => normalizeLocalPlaylist(p, apiClientProps.serverId));
        return {
            items,
            startIndex: query.startIndex ?? 0,
            totalRecordCount: items.length,
        };
    },
    getPlaylistListCount: async ({ apiClientProps }) => {
        const res = await getBridge().query<{ totalRecordCount: number }>(
            apiClientProps.serverId,
            'getPlaylists',
        );
        return res.totalRecordCount;
    },
    getPlaylistSongIds: async ({ apiClientProps, query }) => {
        const raw = await getBridge().query<null | (RawLocalPlaylist & { songs: RawLocalTrack[] })>(
            apiClientProps.serverId,
            'getPlaylistDetail',
            { id: query.id },
        );
        const ids = raw?.songs.map((s) => s.id) ?? [];
        return {
            items: ids,
            startIndex: 0,
            totalRecordCount: ids.length,
        };
    },
    getPlaylistSongList: async ({ apiClientProps, query }) => {
        const raw = await getBridge().query<null | (RawLocalPlaylist & { songs: RawLocalTrack[] })>(
            apiClientProps.serverId,
            'getPlaylistDetail',
            { id: query.id },
        );
        const songs = (raw?.songs ?? []).map((s) => normalizeLocalSong(s, apiClientProps.serverId));
        return {
            items: songs,
            startIndex: 0,
            totalRecordCount: songs.length,
        };
    },
    getPlayQueue: async ({ apiClientProps }) => {
        const raw = await getBridge().query<null | {
            currentIndex: number;
            positionMs: number;
            songs: RawLocalTrack[];
            updatedAt: number;
        }>(apiClientProps.serverId, 'getPlayQueue');
        if (!raw) {
            return {
                changed: '',
                changedBy: 'local',
                currentIndex: 0,
                entry: [],
                positionMs: 0,
                username: 'local',
            };
        }
        return {
            changed: new Date(raw.updatedAt).toISOString(),
            changedBy: 'local',
            currentIndex: raw.currentIndex,
            entry: raw.songs.map((s) => normalizeLocalSong(s, apiClientProps.serverId)),
            positionMs: raw.positionMs,
            username: 'local',
        };
    },
    getRandomSongList: async ({ apiClientProps, query }) => {
        const page = await getBridge().query<LocalPage<RawLocalTrack>>(
            apiClientProps.serverId,
            'getRandomSongs',
            {
                limit: query.limit ?? 50,
                musicFolderIds: toArray(query.musicFolderId),
            },
        );
        return {
            items: page.items.map((s) => normalizeLocalSong(s, apiClientProps.serverId)),
            startIndex: 0,
            totalRecordCount: page.totalRecordCount,
        };
    },
    getRoles: async () => [],
    getScanStatus: async ({ apiClientProps }) => getBridge().scanStatus(apiClientProps.serverId),
    getServerInfo: async ({ apiClientProps }) => ({
        features: {
            [ServerFeature.LYRICS_SINGLE_STRUCTURED]: [1],
            [ServerFeature.MUSIC_FOLDER_MULTISELECT]: [1],
            [ServerFeature.SERVER_PLAY_QUEUE]: [1],
        },
        id: apiClientProps.serverId,
        version: 'local-1',
    }),
    getSimilarSongs: async ({ apiClientProps, query }) => {
        const res = await getBridge().query<{ items: RawLocalTrack[] }>(
            apiClientProps.serverId,
            'getSimilarSongs',
            { id: query.songId, limit: query.count ?? 25 },
        );
        return res.items.map((s) => normalizeLocalSong(s, apiClientProps.serverId));
    },
    getSongDetail: async ({ apiClientProps, query }) => {
        const raw = await getBridge().query<null | RawLocalTrack>(
            apiClientProps.serverId,
            'getSongDetail',
            { id: query.id },
        );
        if (!raw) throw new Error('Song not found');
        return normalizeLocalSong(raw, apiClientProps.serverId);
    },
    getSongList: async ({ apiClientProps, query }) => {
        const page = await getBridge().query<LocalPage<RawLocalTrack>>(
            apiClientProps.serverId,
            'getSongs',
            pageParams(query),
        );
        return {
            items: page.items.map((s) => normalizeLocalSong(s, apiClientProps.serverId)),
            startIndex: page.startIndex,
            totalRecordCount: page.totalRecordCount,
        };
    },
    getSongListCount: async ({ apiClientProps, query }) => {
        const page = await getBridge().query<LocalPage<RawLocalTrack>>(
            apiClientProps.serverId,
            'getSongs',
            { ...pageParams(query), limit: 1, startIndex: 0 },
        );
        return page.totalRecordCount;
    },
    getStreamUrl: async ({ apiClientProps, query }) => {
        const res = await getBridge().query<{ url: string }>(
            apiClientProps.serverId,
            'getStreamUrl',
            { id: query.id },
        );
        return res.url;
    },
    getTopSongs: async ({ apiClientProps, query }) => {
        const res = await getBridge().query<{ items: RawLocalTrack[] }>(
            apiClientProps.serverId,
            'getTopSongs',
            { artist: query.artist, limit: query.limit ?? 25 },
        );
        const items = res.items.map((s) => normalizeLocalSong(s, apiClientProps.serverId));
        return {
            items,
            startIndex: 0,
            totalRecordCount: items.length,
        };
    },
    getUserInfo: async ({ apiClientProps }) => {
        const server = apiClientProps.server;
        if (server?.localFolders && server.localFolders.length > 0) {
            await getBridge().register({
                folders: server.localFolders,
                libraryId: server.id,
                name: server.name,
            });
        }
        return {
            createdAt: null,
            email: null,
            id: 'local',
            isAdmin: true,
            lastLoginAt: null,
            name: 'Local',
            updatedAt: null,
        };
    },
    movePlaylistItem: async ({ apiClientProps, query }) => {
        await getBridge().query(apiClientProps.serverId, 'movePlaylistItem', {
            fromIndex: query.startingIndex,
            id: query.playlistId,
            toIndex: query.endingIndex,
        });
    },
    refreshItems: async () => null,
    removeFromPlaylist: async ({ apiClientProps, query }) => {
        const indices = (query.songId ?? [])
            .map((v) => Number.parseInt(v, 10))
            .filter((n) => Number.isFinite(n));
        await getBridge().query(apiClientProps.serverId, 'removeFromPlaylist', {
            id: query.id,
            indices: indices.length === (query.songId?.length ?? 0) ? indices : [],
            songIds: indices.length === (query.songId?.length ?? 0) ? [] : (query.songId ?? []),
        });
        return null;
    },
    replacePlaylist: async ({ apiClientProps, body, query }) => {
        await getBridge().query(apiClientProps.serverId, 'setPlaylistSongs', {
            id: query.id,
            songIds: body.songId ?? [],
        });
        return null;
    },
    savePlayQueue: async ({ apiClientProps, query }) => {
        const songs = query.songs ?? [];
        await getBridge().query(apiClientProps.serverId, 'savePlayQueue', {
            currentIndex: query.currentIndex ?? 0,
            positionMs: Math.round(query.positionMs ?? 0),
            trackIds: songs,
        });
    },
    scrobble: async ({ apiClientProps, query }) => {
        await getBridge().query(apiClientProps.serverId, 'scrobble', {
            id: query.id,
            submission: Boolean(query.submission),
        });
        return null;
    },
    search: async ({ apiClientProps, query }) => {
        const res = await getBridge().query<{
            albumArtists: RawLocalArtist[];
            albums: RawLocalAlbum[];
            songs: RawLocalTrack[];
        }>(apiClientProps.serverId, 'search', {
            albumLimit: query.albumLimit ?? 20,
            artistLimit: query.albumArtistLimit ?? 20,
            query: query.query,
            songLimit: query.songLimit ?? 20,
        });
        return {
            albumArtists: res.albumArtists.map((a) =>
                normalizeLocalArtist(a, apiClientProps.serverId, LibraryItem.ALBUM_ARTIST),
            ),
            albums: res.albums.map((a) => normalizeLocalAlbum(a, apiClientProps.serverId)),
            songs: res.songs.map((s) => normalizeLocalSong(s, apiClientProps.serverId)),
        };
    },
    setPlaylistSongs: async ({ apiClientProps, body }) => {
        await getBridge().query(apiClientProps.serverId, 'setPlaylistSongs', {
            id: body.id,
            songIds: body.songIds,
        });
        return null;
    },
    setRating: async ({ apiClientProps, query }) => {
        await getBridge().query(apiClientProps.serverId, 'setRating', {
            ids: query.id ?? [],
            itemType: toItemTypeKey(query.type),
            rating: query.rating ?? 0,
        });
        return null;
    },
    startLibraryScan: async ({ apiClientProps }) => {
        await getBridge().scan(apiClientProps.serverId, false);
        return null;
    },
    updateInternetRadioStation: async ({ apiClientProps, body, query }) => {
        useRadioStore.getState().actions.updateStation(apiClientProps.serverId, query.id, {
            homepageUrl: body.homepageUrl || null,
            name: body.name,
            streamUrl: body.streamUrl,
        });
        return null;
    },
    updatePlaylist: async ({ apiClientProps, body, query }) => {
        await getBridge().query(apiClientProps.serverId, 'updatePlaylist', {
            comment: body.comment,
            id: query.id,
            name: body.name,
            public: body.public,
        });
        return null;
    },
};
