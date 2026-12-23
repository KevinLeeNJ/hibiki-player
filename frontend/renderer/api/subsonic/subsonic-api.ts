import { initClient, initContract } from '@ts-rest/core';
import axios, { AxiosError, AxiosRequestConfig, AxiosResponse, isAxiosError } from 'axios';
import qs from 'qs';
import { z } from 'zod';

import i18n from '/@/i18n/i18n';
import { ApiNetworkError } from '/@/renderer/api/network-error';
import { validateResponse } from '/@/renderer/api/response-validation';
import { authenticationFailure } from '/@/renderer/api/utils';
import { useAuthStore } from '/@/renderer/store';
import { getServerUrl } from '/@/renderer/utils/normalize-server-url';
import { ssType } from '/@/shared/api/subsonic/subsonic-types';
import { hasFeature } from '/@/shared/api/utils';
import { toast } from '/@/shared/components/toast/toast';
import { APP_NAME } from '/@/shared/constants/app-identity';
import { ServerListItemWithCredential } from '/@/shared/types/domain-types';
import { ServerFeature } from '/@/shared/types/features-types';

const SUBSONIC_AUTH_ERROR_CODE = 40;

const c = initContract();

const { _parameters: params, _response: result } = ssType;

const read = <P extends string, R extends z.ZodTypeAny>(path: P, schema: R) => ({
    method: 'GET' as const,
    path,
    responses: { 200: schema },
});

const get = <P extends string, Q extends z.ZodTypeAny, R extends z.ZodTypeAny>(
    path: P,
    query: Q,
    schema: R,
) => ({
    ...read(path, schema),
    query,
});

export const contract = c.router({
    authenticate: get('getUser.view', params.authenticate, result.authenticate),
    createFavorite: get('star.view', params.createFavorite, result.createFavorite),
    createPlaylist: get('createPlaylist.view', params.createPlaylist, result.createPlaylist),
    deletePlaylist: get('deletePlaylist.view', params.deletePlaylist, result.baseResponse),
    getAlbum: get('getAlbum.view', params.getAlbum, result.getAlbum),
    getAlbumList2: get('getAlbumList2.view', params.getAlbumList2, result.getAlbumList2),
    getArtist: get('getArtist.view', params.getArtist, result.getArtist),
    getArtistInfo2: get('getArtistInfo2.view', params.artistInfo, result.artistInfo2),
    getArtists: get('getArtists.view', params.getArtists, result.getArtists),
    getGenres: get('getGenres.view', params.getGenres, result.getGenres),
    getIndexes: get('getIndexes.view', params.getIndexes, result.getIndexes),
    getMusicDirectory: get(
        'getMusicDirectory.view',
        params.getMusicDirectory,
        result.getMusicDirectory,
    ),
    getMusicFolderList: read('getMusicFolders.view', result.musicFolderList),
    getPlaylist: get('getPlaylist.view', params.getPlaylist, result.getPlaylist),
    getPlaylists: get('getPlaylists.view', params.getPlaylists, result.getPlaylists),
    getPlayQueue: read('getPlayQueue.view', result.playQueue),
    getPlayQueueByIndex: read('getPlayQueueByIndex.view', result.playQueueByIndex),
    getRandomSongList: get('getRandomSongs.view', params.randomSongList, result.randomSongList),
    // Only Navidrome accepts multiple folder IDs on this OpenSubsonic endpoint.
    getRandomSongListMultipleFolderIds: get(
        'getRandomSongs.view',
        params.randomSongListMultipleFolderIds,
        result.randomSongList,
    ),
    getScanStatus: get('getScanStatus.view', params.getScanStatus, result.getScanStatus),
    getServerInfo: read('getOpenSubsonicExtensions.view', result.serverInfo),
    getSimilarSongs: get('getSimilarSongs.view', params.similarSongs, result.similarSongs),
    getSimilarSongs2: get('getSimilarSongs2.view', params.similarSongs2, result.similarSongs2),
    getSong: get('getSong.view', params.getSong, result.getSong),
    getSongsByGenre: get('getSongsByGenre.view', params.getSongsByGenre, result.getSongsByGenre),
    getStarred: get('getStarred.view', params.getStarred, result.getStarred),
    getStructuredLyrics: get(
        'getLyricsBySongId.view',
        params.structuredLyrics,
        result.structuredLyrics,
    ),
    getTopSongsList: get('getTopSongs.view', params.topSongsList, result.topSongsList),
    getTranscodeDecision: {
        body: ssType._body.getTranscodeDecision,
        method: 'POST',
        path: 'getTranscodeDecision.view',
        query: params.getTranscodeDecision,
        responses: {
            200: result.getTranscodeDecision,
        },
    },
    getUser: get('getUser.view', params.user, result.user),
    jukeboxControl: get('jukeboxControl.view', params.jukeboxControl, result.jukeboxControl),
    ping: read('ping.view', result.ping),
    removeFavorite: get('unstar.view', params.removeFavorite, result.removeFavorite),
    reportPlayback: get('reportPlayback.view', params.reportPlayback, result.reportPlayback),
    savePlayQueue: get('savePlayQueue.view', params.saveQueue, result.saveQueue),
    savePlayQueueByIndex: get(
        'savePlayQueueByIndex.view',
        params.savePlayQueueByIndex,
        result.saveQueue,
    ),
    scrobble: get('scrobble.view', params.scrobble, result.scrobble),
    search3: get('search3.view', params.search3, result.search3),
    setRating: get('setRating.view', params.setRating, result.setRating),
    startScan: get('startScan.view', params.startScan, result.startScan),
    updatePlaylist: get('updatePlaylist.view', params.updatePlaylist, result.baseResponse),
});

const axiosClient = axios.create({
    timeout: 15_000,
});

axiosClient.defaults.paramsSerializer = (params) => {
    return qs.stringify(params, { arrayFormat: 'repeat' });
};

type TaggedRequestConfig = AxiosRequestConfig & { _serverId?: string };

axiosClient.interceptors.response.use(
    (response) => {
        const data = response.data;
        const subsonic =
            data && typeof data === 'object'
                ? (data as Record<string, any>)['subsonic-response']
                : null;

        if (!subsonic || typeof subsonic !== 'object') {
            return response;
        }

        if (subsonic.status !== 'ok') {
            // Suppress code related to non-linked lastfm or spotify from Navidrome
            const errorCode = subsonic.error?.code;
            if (errorCode !== 0 && errorCode !== undefined) {
                const currentServer = useAuthStore.getState().currentServer;
                const requestServerId = (response.config as TaggedRequestConfig | undefined)
                    ?._serverId;
                const matchesActiveServer =
                    !requestServerId || requestServerId === currentServer?.id;
                const isAuthenticated = Boolean(currentServer?.credential);
                const errorMessage = subsonic.error?.message as string | undefined;
                // Servers may return code as string ("40") — coerce before comparing
                const numericCode = Number(errorCode);
                const isAuthError = numericCode === SUBSONIC_AUTH_ERROR_CODE;

                if (isAuthenticated && matchesActiveServer && isAuthError) {
                    authenticationFailure(currentServer, errorMessage);
                } else if (isAuthenticated && matchesActiveServer) {
                    toast.error({
                        message: errorMessage,
                        title: i18n.t('error.genericError') as string,
                    });
                }

                // Since we do status === 200, override this value with the error code
                response.status = numericCode || errorCode;
            }
        }

        return response;
    },
    (error) => {
        return Promise.reject(error);
    },
);

const keysToSkipEmptyCheck = new Set([
    'artist',
    'comment',
    'genre',
    'name',
    'query',
    'u',
    'username',
]);

const parsePath = (fullPath: string) => {
    const [path, params] = fullPath.split('?');

    const url = new URLSearchParams(params);
    const notNilParams: Record<string, string[]> = {};

    for (const [key, value] of url) {
        if (!keysToSkipEmptyCheck.has(key) && (value === 'undefined' || value === 'null')) {
            continue;
        }

        let realKey = key;

        if (key.includes('[') && key.includes(']')) {
            realKey = key.split('[')[0];
        }

        if (realKey in notNilParams) {
            notNilParams[realKey].push(value);
        } else {
            notNilParams[realKey] = [value];
        }
    }

    return {
        params: notNilParams,
        path,
    };
};

const silentlyTransformResponse = (data: any) => {
    if (typeof data !== 'string') {
        return data;
    }

    let jsonBody: any;
    try {
        jsonBody = JSON.parse(data);
    } catch {
        return data;
    }

    const subsonic = jsonBody?.['subsonic-response'];
    const status = subsonic?.status;

    if (status && status !== 'ok' && subsonic.error && typeof subsonic.error === 'object') {
        subsonic.error.code = 0;
    }

    return jsonBody;
};

export function parseSubsonicCredentialParams(
    credential: string,
    username: string,
): Record<string, string> {
    const authParams: Record<string, string> = {};
    try {
        authParams.u = decodeURIComponent(username);
    } catch {
        authParams.u = username;
    }

    const parsed = new URLSearchParams(credential);
    const s = parsed.get('s');
    const t = parsed.get('t');
    const p = parsed.get('p');

    if (s !== null && t !== null) {
        authParams.s = s;
        authParams.t = t;
    } else if (p !== null) {
        authParams.p = p;
    }

    return authParams;
}

export const ssApiClient = (args: {
    forceRemoteUrl?: boolean;
    server: null | ServerListItemWithCredential;
    signal?: AbortSignal;
    silent?: boolean;
    url?: string;
}) => {
    const { forceRemoteUrl, server, signal, silent, url } = args;

    return initClient(contract, {
        api: async ({ body, headers, method, path, rawQuery, route }) => {
            if (server && !server.credential) {
                throw new Error('Not authenticated');
            }

            let baseUrl: string | undefined;
            const authParams: Record<string, any> = {};

            const { params, path: api } = parsePath(path);

            if (server) {
                const serverUrl = getServerUrl(server, forceRemoteUrl);
                baseUrl = serverUrl ? `${serverUrl}/rest` : undefined;
                Object.assign(
                    authParams,
                    parseSubsonicCredentialParams(server.credential, server.username),
                );
            } else {
                baseUrl = url;
            }

            const request: TaggedRequestConfig = {
                _serverId: server?.id,
                headers,
                signal,
                // In cases where we have a fallback, don't notify the error
                transformResponse: silent ? silentlyTransformResponse : undefined,
                url: `${baseUrl}/${api}`,
            };

            const isGetTranscodeDecisionPost =
                method === 'POST' && api === 'getTranscodeDecision.view';

            if (isGetTranscodeDecisionPost && body != null) {
                request.method = 'POST';
                request.headers = {
                    ...headers,
                    'Content-Type': 'application/json',
                };
                request.data = body;
                request.params = {
                    c: APP_NAME,
                    f: 'json',
                    v: '1.13.0',
                    ...authParams,
                    ...(typeof rawQuery === 'object' && rawQuery !== null
                        ? (rawQuery as Record<string, unknown>)
                        : {}),
                };
            } else if (hasFeature(server, ServerFeature.OS_FORM_POST)) {
                headers['Content-Type'] = 'application/x-www-form-urlencoded';
                request.method = 'POST';
                const data = {
                    c: APP_NAME,
                    f: 'json',
                    v: '1.13.0',
                    ...authParams,
                    ...params,
                };
                request.data = qs.stringify(data, { arrayFormat: 'repeat' });
            } else {
                const data = {
                    c: APP_NAME,
                    f: 'json',
                    v: '1.13.0',
                    ...authParams,
                    ...params,
                };
                request.method = method;
                request.params = data;
            }

            try {
                const result =
                    await axiosClient.request<z.infer<typeof ssType._response.baseResponse>>(
                        request,
                    );
                const subsonicBody =
                    result.data &&
                    typeof result.data === 'object' &&
                    'subsonic-response' in result.data
                        ? result.data['subsonic-response']
                        : undefined;
                if (!subsonicBody) {
                    throw new Error('Invalid Subsonic response from server');
                }
                validateResponse({
                    controller: 'Subsonic',
                    method,
                    path: api,
                    response: subsonicBody,
                    route,
                    status: result.status,
                    validationResponse: result.data,
                });

                return {
                    body: subsonicBody,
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
                        controller: 'Subsonic',
                        method,
                        path: api,
                        response: response?.data?.['subsonic-response'] ?? response?.data,
                        route,
                        status: response?.status,
                        validationResponse: response?.data,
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
    });
};
