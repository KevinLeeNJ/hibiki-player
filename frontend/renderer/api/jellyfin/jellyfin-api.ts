import { initClient, initContract } from '@ts-rest/core';
import axios, { AxiosError, AxiosRequestConfig, AxiosResponse, isAxiosError, Method } from 'axios';
import debounce from 'lodash/debounce';
import omitBy from 'lodash/omitBy';
import qs from 'qs';
import { z } from 'zod';

import packageJson from '../../../../package.json';

import i18n from '/@/i18n/i18n';
import { ApiNetworkError } from '/@/renderer/api/network-error';
import { validateResponse } from '/@/renderer/api/response-validation';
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

const axiosClient = axios.create({
    timeout: 15_000,
});

axiosClient.defaults.paramsSerializer = (params) => {
    return qs.stringify(params, { arrayFormat: 'repeat' });
};

type TaggedJellyfinRequestConfig = AxiosRequestConfig & { _serverId?: string };

const debouncedAuthFailure = debounce(authenticationFailure, 1000);

axiosClient.interceptors.response.use(
    (response) => {
        return response;
    },
    (error) => {
        if (error.response && error.response.status === 401) {
            const currentServer = useAuthStore.getState().currentServer;
            const requestServerId = (error.config as TaggedJellyfinRequestConfig | undefined)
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

const parsePath = (fullPath: string) => {
    const [path, params] = fullPath.split('?');

    const parsedParams = qs.parse(params);
    const notNilParams = omitBy(parsedParams, (value) => value === 'undefined' || value === 'null');

    return {
        params: notNilParams,
        path,
    };
};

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

            const { params, path: api } = parsePath(path);

            if (server) {
                const serverUrl = getServerUrl(server, forceRemoteUrl);
                baseUrl = serverUrl;
                token = server?.credential;
            } else {
                baseUrl = url;
            }

            try {
                const requestConfig: TaggedJellyfinRequestConfig = {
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
                const result = await axiosClient.request(requestConfig);
                validateResponse({
                    controller: 'Jellyfin',
                    method,
                    path: api,
                    response: result.data,
                    route,
                    status: result.status,
                });
                return {
                    body: result.data,
                    headers: result.headers as any,
                    status: result.status,
                };
            } catch (e: any | AxiosError | Error) {
                if (isAxiosError(e)) {
                    if (axios.isCancel?.(e) || e.code === 'ERR_CANCELED') {
                        throw e;
                    }
                    if (e.code === 'ERR_NETWORK' || !e.response) {
                        throw new ApiNetworkError(i18n.t('error.networkError') as string, {
                            cause: e,
                            code: e.code,
                        });
                    }

                    const error = e as AxiosError;
                    const response = error.response as AxiosResponse;
                    validateResponse({
                        controller: 'Jellyfin',
                        method,
                        path: api,
                        response: response?.data,
                        route,
                        status: response?.status,
                    });
                    return {
                        body: response?.data,
                        headers: response?.headers as any,
                        status: response?.status,
                    };
                }
                throw e;
            }
        },
        baseHeaders: {
            'Content-Type': 'application/json',
        },
        baseUrl: '',
        jsonQuery: false,
    });
};
