import axios, { AxiosInstance, AxiosRequestConfig, AxiosResponse, isAxiosError } from 'axios';
import omitBy from 'lodash/omitBy';
import qs from 'qs';

import i18n from '/@/i18n/i18n';
import { ApiNetworkError } from '/@/renderer/api/network-error';
import { validateResponse } from '/@/renderer/api/response-validation';

export type TaggedServerRequestConfig = AxiosRequestConfig & {
    _authRetried?: boolean;
    _serverId?: string;
    headers?: Record<string, any>;
};

export const createApiAxiosClient = (): AxiosInstance => {
    const client = axios.create({
        timeout: 15_000,
    });

    client.defaults.paramsSerializer = (params) => {
        return qs.stringify(params, { arrayFormat: 'repeat' });
    };

    return client;
};

export const parseApiPath = (
    fullPath: string,
    options?: { flattenIndexedArrays?: boolean },
): { params: Record<string, any>; path: string } => {
    const [path, rawParams] = fullPath.split('?');
    const parsedParams = qs.parse(rawParams);

    let normalizedParams: Record<string, any> = parsedParams;
    if (options?.flattenIndexedArrays) {
        normalizedParams = {};
        Object.keys(parsedParams).forEach((key) => {
            const value = parsedParams[key];
            const isIndexedArrayObject =
                typeof value === 'object' && Object.keys(value || {}).includes('0');
            normalizedParams[key] = isIndexedArrayObject ? Object.values(value || {}) : value;
        });
    }

    return {
        params: omitBy(normalizedParams, (value) => value === 'undefined' || value === 'null'),
        path,
    };
};

export async function executeApiRequest<TData = any>({
    axiosClient,
    controller,
    extractValidationResponse,
    mapErrorBody,
    mapSuccessBody,
    method,
    path,
    requestConfig,
    route,
}: {
    axiosClient: AxiosInstance;
    controller: 'Jellyfin' | 'Navidrome' | 'Subsonic';
    extractValidationResponse?: (
        data: any,
        headers: any,
    ) => {
        response: unknown;
        validationResponse?: unknown;
    };
    mapErrorBody?: (response: AxiosResponse | undefined) => any;
    mapSuccessBody?: (result: AxiosResponse<TData>) => any;
    method: string;
    path: string;
    requestConfig: TaggedServerRequestConfig;
    route: any;
}): Promise<{ body: any; headers: any; status: number }> {
    try {
        const result = await axiosClient.request<TData>(requestConfig);
        const body = mapSuccessBody ? mapSuccessBody(result) : result.data;
        const validation: { response: unknown; validationResponse?: unknown } =
            extractValidationResponse
                ? extractValidationResponse(result.data, result.headers)
                : { response: body };

        validateResponse({
            controller,
            method,
            path,
            response: validation.response,
            route,
            status: result.status,
            ...(validation.validationResponse !== undefined
                ? { validationResponse: validation.validationResponse }
                : {}),
        });

        return {
            body,
            headers: result.headers as any,
            status: result.status,
        };
    } catch (e: unknown) {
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

            const response = e.response as AxiosResponse;
            const body = mapErrorBody ? mapErrorBody(response) : response?.data;
            const validation: { response: unknown; validationResponse?: unknown } =
                extractValidationResponse
                    ? extractValidationResponse(response?.data, response?.headers)
                    : { response: body };

            validateResponse({
                controller,
                method,
                path,
                response: validation.response,
                route,
                status: response?.status,
                ...(validation.validationResponse !== undefined
                    ? { validationResponse: validation.validationResponse }
                    : {}),
            });

            return {
                body,
                headers: response?.headers as any,
                status: response?.status,
            };
        }
        throw e;
    }
}
