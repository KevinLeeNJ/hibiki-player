import { initClient, initContract } from '@ts-rest/core';
import { Method } from 'axios';
import debounce from 'lodash/debounce';
import { z } from 'zod';

import packageJson from '../../../../package.json';

import {
    createApiAxiosClient,
    executeApiRequest,
    parseApiPath,
    TaggedServerRequestConfig,
} from '/@/renderer/api/api-client-helpers';
import { authenticationFailure } from '/@/renderer/api/utils';
import { useAuthStore } from '/@/renderer/store';
import { getServerUrl } from '/@/renderer/utils/normalize-server-url';
import { jfType } from '/@/shared/api/jellyfin/jellyfin-types';
import { getClientType } from '/@/shared/api/utils';
import { APP_NAME } from '/@/shared/constants/app-identity';
import { ServerListItemWithCredential } from '/@/shared/types/domain-types';

const c = initContract();

const { _parameters: params, _response: result } = jfType;

const read = <P extends string, R extends z.ZodTypeAny>(path: P, schema: R) => ({
    method: 'GET' as const,
    path,
    responses: { 200: schema, 400: result.error },
});

const get = <P extends string, Q extends z.ZodTypeAny, R extends z.ZodTypeAny>(
    path: P,
    query: Q,
    schema: R,
) => ({
    ...read(path, schema),
    query,
});

const write = <
    M extends 'DELETE' | 'POST' | 'PUT',
    P extends string,
    B extends null | z.ZodTypeAny,
    R extends z.ZodTypeAny,
>(
    method: M,
    path: P,
    body: B,
    schema: R,
) => ({
    body,
    method,
    path,
    responses: { 200: schema, 400: result.error },
});

export const contract = c.router({
    addToPlaylist: {
        body: z.null(),
        method: 'POST',
        path: 'playlists/:id/items',
        query: params.addToPlaylist,
        responses: {
            204: result.addToPlaylist,
            400: result.error,
        },
    },
    authenticate: write(
        'POST',
        'users/authenticatebyname',
        params.authenticate,
        result.authenticate,
    ),
    createFavorite: write(
        'POST',
        'users/:userId/favoriteitems/:id',
        params.favorite,
        result.favorite,
    ),
    createPlaylist: write('POST', 'playlists', params.createPlaylist, result.createPlaylist),
    deleteArtistImage: {
        body: null,
        method: 'DELETE',
        path: 'Items/:id/Images/Primary',
        responses: {
            204: result.deleteArtistImage,
            400: result.error,
        },
    },
    deletePlaylist: {
        body: null,
        method: 'DELETE',
        path: 'items/:id',
        responses: {
            204: result.deletePlaylist,
            400: result.error,
        },
    },
    deletePlaylistImage: {
        body: null,
        method: 'DELETE',
        path: 'Items/:id/Images/Primary',
        responses: {
            204: result.deletePlaylistImage,
            400: result.error,
        },
    },
    getAlbumArtistDetail: get(
        'users/:userId/items/:id',
        params.albumArtistDetail,
        result.albumArtist,
    ),
    getAlbumArtistList: get('artists/albumArtists', params.albumArtistList, result.albumArtistList),
    getAlbumDetail: get('users/:userId/items/:id', params.albumDetail, result.album),
    getAlbumList: get('users/:userId/items', params.albumList, result.albumList),
    getArtistList: get('artists', params.albumArtistList, result.albumArtistList),
    getFilterList: get('items/filters', params.filterList, result.filters),
    getFolder: get('users/:userId/items', params.folder, result.folderList),
    getGenreList: get('musicgenres', params.genreList, result.genreList),
    getInstantMix: get('items/:itemId/InstantMix', params.similarSongs, result.songList),
    getMusicFolderList: read('users/:userId/items', result.musicFolderList),
    getPlaylistDetail: get('users/:userId/items/:id', params.playlistDetail, result.playlist),
    getPlaylistList: get('users/:userId/items', params.playlistList, result.playlistList),
    getPlaylistSongList: get('playlists/:id/items', params.songList, result.playlistSongList),
    getPlayQueue: get('sessions', params.getQueue, result.getSessions),
    getScheduledTasks: read('ScheduledTasks', result.scheduledTasks),
    getServerInfo: read('system/info', result.serverInfo),
    getSimilarArtistList: get(
        'artists/:id/similar',
        params.similarArtistList,
        result.albumArtistList,
    ),
    getSimilarSongs: get('items/:itemId/similar', params.similarSongs, result.similarSongs),
    getSongDetail: read('users/:userId/items/:id', result.song),
    getSongList: get('users/:userId/items', params.songList, result.songList),
    getSongLyrics: {
        method: 'GET',
        path: 'audio/:id/Lyrics',
        responses: {
            200: result.lyrics,
            404: result.error,
        },
    },
    getStudioList: get('studios', params.studioList, result.studioList),
    getTopSongsList: get('users/:userId/items', params.songList, result.topSongsList),
    getUser: read('users/:id', result.user),
    quickConnectAuthenticate: write(
        'POST',
        'Users/AuthenticateWithQuickConnect',
        params.quickConnectAuthenticate,
        result.authenticate,
    ),
    quickConnectEnabled: read('QuickConnect/Enabled', z.boolean()),
    quickConnectInitiate: write(
        'POST',
        'QuickConnect/Initiate',
        z.null(),
        result.quickConnectResult,
    ),
    quickConnectState: get(
        'QuickConnect/Connect',
        z.object({ secret: z.string() }),
        result.quickConnectResult,
    ),
    refreshItem: {
        body: z.null(),
        method: 'POST',
        path: 'Items/:id/Refresh',
        query: z.object({
            ImageRefreshMode: z.string().optional(),
            MetadataRefreshMode: z.string().optional(),
            Recursive: z.boolean().optional(),
            RegenerateTrickplay: z.boolean().optional(),
            ReplaceAllImages: z.boolean().optional(),
            ReplaceAllMetadata: z.boolean().optional(),
        }),
        responses: {
            204: z.null(),
            400: result.error,
        },
    },
    removeFavorite: write(
        'DELETE',
        'users/:userId/favoriteitems/:id',
        params.favorite,
        result.favorite,
    ),
    removeFromPlaylist: {
        body: null,
        method: 'DELETE',
        path: 'playlists/:id/items',
        query: params.removeFromPlaylist,
        responses: {
            200: result.removeFromPlaylist,
            400: result.error,
        },
    },
    savePlayQueue: write('POST', 'sessions/playing', params.saveQueue, result.scrobble),
    scrobblePlaying: write('POST', 'sessions/playing', params.scrobble, result.scrobble),
    scrobbleProgress: write('POST', 'sessions/playing/progress', params.scrobble, result.scrobble),
    scrobbleStopped: write('POST', 'sessions/playing/stopped', params.scrobble, result.scrobble),
    search: get('users/:userId/items', params.search, result.search),
    updatePlaylist: write('POST', 'playlists/:id', params.updatePlaylist, result.updatePlaylist),
});

const axiosClient = createApiAxiosClient();

const debouncedAuthFailure = debounce(authenticationFailure, 1000);

axiosClient.interceptors.response.use(
    (response) => {
        return response;
    },
    (error) => {
        if (error.response && error.response.status === 401) {
            const currentServer = useAuthStore.getState().currentServer;
            const requestServerId = (error.config as TaggedServerRequestConfig | undefined)
                ?._serverId;

            if (!requestServerId || requestServerId === currentServer?.id) {
                if (currentServer) {
                    useAuthStore
                        .getState()
                        .actions.updateServer(currentServer.id, { credential: undefined });
                }

                debouncedAuthFailure(currentServer);
            }
        }

        return Promise.reject(error);
    },
);

export const createAuthHeader = (): string => {
    return `MediaBrowser Client="${APP_NAME}", Device="${getClientType()}", DeviceId="${
        useAuthStore.getState().deviceId
    }", Version="${packageJson.version}"`;
};

export const jfApiClient = (args: {
    forceRemoteUrl?: boolean;
    server: null | ServerListItemWithCredential;
    signal?: AbortSignal;
    url?: string;
}) => {
    const { forceRemoteUrl, server, signal, url } = args;

    return initClient(contract, {
        api: async ({ body, headers, method, path, route }) => {
            let baseUrl: string | undefined;
            let token: string | undefined;

            const { params, path: api } = parseApiPath(path);

            if (server) {
                const serverUrl = getServerUrl(server, forceRemoteUrl);
                baseUrl = serverUrl;
                token = server?.credential;
            } else {
                baseUrl = url;
            }

            const requestConfig: TaggedServerRequestConfig = {
                _serverId: server?.id,
                data: body,
                headers: {
                    ...headers,
                    ...(token
                        ? { Authorization: createAuthHeader().concat(`, Token="${token}"`) }
                        : { Authorization: createAuthHeader() }),
                },
                method: method as Method,
                params,
                signal,
                url: `${baseUrl}/${api}`,
            };

            return executeApiRequest({
                axiosClient,
                controller: 'Jellyfin',
                method,
                path: api,
                requestConfig,
                route,
            });
        },
        baseHeaders: {
            'Content-Type': 'application/json',
        },
        baseUrl: '',
        jsonQuery: false,
    });
};
