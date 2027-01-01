import type { z } from 'zod';

import { initClient, initContract } from '@ts-rest/core';
import axios, { isAxiosError, Method } from 'axios';
import debounce from 'lodash/debounce';

import i18n from '/@/i18n/i18n';
import {
    createApiAxiosClient,
    executeApiRequest,
    parseApiPath,
    TaggedServerRequestConfig,
} from '/@/renderer/api/api-client-helpers';
import { isTransientNetworkError } from '/@/renderer/api/network-error';
import { authenticationFailure } from '/@/renderer/api/utils';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { useAuthStore } from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { getServerUrl } from '/@/renderer/utils/normalize-server-url';
import { ndType } from '/@/shared/api/navidrome/navidrome-types';
import { resultWithHeaders } from '/@/shared/api/utils';
import { toast } from '/@/shared/components/toast/toast';
import { ServerListItemWithCredential } from '/@/shared/types/domain-types';

const localSettings = isDesktop() ? (getDesktopBridge()?.localSettings ?? null) : null;

const c = initContract();

const { _parameters: params, _response: result } = ndType;

const responses = <R extends z.ZodTypeAny>(schema: R) => ({
    200: resultWithHeaders(schema),
    500: resultWithHeaders(result.error),
});

const read = <P extends string, R extends z.ZodTypeAny>(path: P, schema: R) => ({
    method: 'GET' as const,
    path,
    responses: responses(schema),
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
    responses: responses(schema),
});

export const contract = c.router({
    addToPlaylist: write('POST', 'playlist/:id/tracks', params.addToPlaylist, result.addToPlaylist),
    authenticate: write('POST', 'auth/login', params.authenticate, result.authenticate),
    createPlaylist: write('POST', 'playlist', params.createPlaylist, result.createPlaylist),
    deleteArtistImage: write('DELETE', 'artist/:id/image', null, result.deleteArtistImage),
    deletePlaylist: write('DELETE', 'playlist/:id', null, result.deletePlaylist),
    deletePlaylistImage: write('DELETE', 'playlist/:id/image', null, result.deletePlaylistImage),
    getAlbumArtistDetail: read('artist/:id', result.albumArtist),
    getAlbumArtistList: get('artist', params.albumArtistList, result.albumArtistList),
    getAlbumDetail: read('album/:id', result.album),
    getAlbumList: get('album', params.albumList, result.albumList),
    getGenreList: get('genre', params.genreList, result.genreList),
    getPlaylistDetail: read('playlist/:id', result.playlist),
    getPlaylistList: get('playlist', params.playlistList, result.playlistList),
    getPlaylistSongList: get('playlist/:id/tracks', params.songList, result.playlistSongList),
    getQueue: read('queue', result.queue),
    getSongDetail: read('song/:id', result.song),
    getSongList: get('song', params.songList, result.songList),
    getTagList: get('tag', params.tagList, result.tagList),
    getUserList: get('user', params.userList, result.userList),
    removeFromPlaylist: {
        body: null,
        method: 'DELETE',
        path: 'playlist/:id/tracks',
        query: params.removeFromPlaylist,
        responses: {
            200: resultWithHeaders(result.removeFromPlaylist),
            500: resultWithHeaders(result.error),
        },
    },
    saveQueue: write('POST', 'queue', params.saveQueue, result.saveQueue),
    shareItem: {
        body: params.shareItem,
        method: 'POST',
        path: 'share',
        responses: {
            200: resultWithHeaders(result.shareItem),
            404: resultWithHeaders(result.error),
            500: resultWithHeaders(result.error),
        },
    },
    updatePlaylist: write('PUT', 'playlist/:id', params.updatePlaylist, result.updatePlaylist),
});

const axiosClient = createApiAxiosClient();

const RETRY_DELAY_MS = 1000;
const limitedFail = debounce(authenticationFailure, RETRY_DELAY_MS);
const TIMEOUT_ERROR = new Error('Navidrome rate limit');

let refreshPromise: null | Promise<string> = null;

async function refreshNavidromeToken(currentServerId: string): Promise<string> {
    if (refreshPromise) {
        return refreshPromise;
    }

    refreshPromise = (async () => {
        const currentServer = useAuthStore.getState().currentServer;
        if (!currentServer || currentServer.id !== currentServerId || !currentServer.savePassword) {
            throw new Error('No saved server credentials');
        }

        const password = localSettings ? await localSettings.passwordGet(currentServer.id) : null;
        if (password === null) {
            throw new Error('Saved password unavailable');
        }

        const loginBaseUrl = getServerUrl(currentServer);
        if (!loginBaseUrl) {
            throw new Error('Server URL unavailable');
        }

        const res = await axios.post(
            `${loginBaseUrl}/auth/login`,
            {
                password,
                username: currentServer.username,
            },
            { timeout: 15_000 },
        );

        if (res.status !== 200 || !res.data?.token) {
            throw new Error(i18n.t('error.authenticationFailed') as string);
        }

        const newCredential = String(res.data.token);
        const subsonicCredential = `u=${encodeURIComponent(currentServer.username)}&s=${encodeURIComponent(res.data.subsonicSalt)}&t=${encodeURIComponent(res.data.subsonicToken)}`;

        useAuthStore.getState().actions.updateServer(currentServer.id, {
            credential: subsonicCredential,
            ndCredential: newCredential,
        });

        return newCredential;
    })().finally(() => {
        refreshPromise = null;
    });

    return refreshPromise;
}

axiosClient.interceptors.response.use(
    (response) => {
        const serverId = useAuthStore.getState().currentServer?.id;
        const requestServerId = (response.config as TaggedServerRequestConfig | undefined)
            ?._serverId;

        if (serverId && (!requestServerId || requestServerId === serverId)) {
            const headerCredential = response.headers['x-nd-authorization'] as string | undefined;

            if (headerCredential) {
                useAuthStore.getState().actions.updateServer(serverId, {
                    ndCredential: headerCredential,
                });
            }
        }

        return response;
    },
    async (error) => {
        const config = error?.config as TaggedServerRequestConfig | undefined;
        if (error?.response?.status === 401) {
            const currentServer = useAuthStore.getState().currentServer;
            const requestServerId = config?._serverId;

            if (!currentServer || (requestServerId && requestServerId !== currentServer.id)) {
                return Promise.reject(error);
            }

            if (localSettings && currentServer.savePassword && config && !config._authRetried) {
                try {
                    const newCredential = await refreshNavidromeToken(currentServer.id);
                    config._authRetried = true;
                    config.headers = {
                        ...config.headers,
                        'x-nd-authorization': `Bearer ${newCredential}`,
                    };
                    return await axiosClient.request(config);
                } catch (newError: any) {
                    if (isAxiosError(newError) && newError.response?.status === 429) {
                        toast.error({
                            message: i18n.t('error.loginRateError') as string,
                            title: i18n.t('error.sessionExpiredError') as string,
                        });
                        useAuthStore.getState().actions.updateServer(currentServer.id, {
                            credential: undefined,
                            ndCredential: undefined,
                        });
                        useAuthStore.getState().actions.setCurrentServer(null);
                        limitedFail.cancel();
                        return Promise.reject(TIMEOUT_ERROR);
                    }

                    if (isTransientNetworkError(newError)) {
                        logger.warn(
                            'Network error during reauthentication - preserving credentials',
                        );
                    } else {
                        limitedFail(currentServer);
                    }
                    return Promise.reject(newError);
                }
            }

            if (isTransientNetworkError(error)) {
                logger.warn('Network error during authentication - preserving credentials');
            } else {
                limitedFail(currentServer);
            }
        }

        return Promise.reject(error);
    },
);

export const ndApiClient = (args: {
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

            const { params, path: api } = parseApiPath(path, { flattenIndexedArrays: true });

            if (server) {
                const serverUrl = getServerUrl(server, forceRemoteUrl);
                baseUrl = serverUrl ? `${serverUrl}/api` : undefined;
                token = server?.ndCredential;
            } else {
                baseUrl = url;
            }

            if (refreshPromise) {
                const refreshed = await refreshPromise.catch(() => null);
                if (refreshed) {
                    token = refreshed;
                }
            }

            const requestConfig: TaggedServerRequestConfig = {
                _serverId: server?.id,
                data: body,
                headers: {
                    ...headers,
                    ...(token && { 'x-nd-authorization': `Bearer ${token}` }),
                },
                method: method as Method,
                params,
                signal,
                url: `${baseUrl}/${api}`,
            };

            return executeApiRequest({
                axiosClient,
                controller: 'Navidrome',
                mapErrorBody: (response) => ({ data: response?.data, headers: response?.headers }),
                mapSuccessBody: (result) => ({ data: result.data, headers: result.headers }),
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
