import type { TauriCall } from '/@/shared/backend/rpc.generated';

import axios, {
    type AxiosAdapter,
    AxiosError,
    type AxiosResponse,
    type InternalAxiosRequestConfig,
} from 'axios';

export type TauriInvokeFn = <T = unknown>(...args: TauriCall) => Promise<T>;

export interface TauriProxyResponse {
    bodyBase64?: string;
    bodyText?: string;
    headers: Record<string, string>;
    status: number;
    statusText: string;
}

interface PersistedServerEntry {
    remoteUrl?: string;
    url?: string;
}

interface ProxyFrameMeta {
    headers: Record<string, string>;
    status: number;
    statusText: string;
}

const textDecoder = new TextDecoder();
const textEncoder = new TextEncoder();

let cachedAuthRaw: null | string = null;
let cachedAuthUrls: string[] = [];
const transientServerUrls = new Set<string>();
const MAX_TRANSIENT_SERVER_URLS = 16;

export function allowTransientServerOrigin(rawUrl: string): void {
    const trimmed = rawUrl.trim();
    if (!trimmed) return;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return;
        if (transientServerUrls.size >= MAX_TRANSIENT_SERVER_URLS) {
            const oldest = transientServerUrls.values().next().value;
            if (oldest) transientServerUrls.delete(oldest);
        }
        transientServerUrls.add(parsed.origin);
    } catch {
        // Ignore malformed candidate server URLs
    }
}

export function clearTransientServerOriginsForTest(): void {
    transientServerUrls.clear();
}

export function createTauriIgnoreSslAdapter(
    invokeFn: TauriInvokeFn,
    fallbackAdapter: AxiosAdapter,
    isEnabled: () => boolean,
): AxiosAdapter {
    const syncedOrigins = new Set<string>();
    const pendingSyncs = new Map<string, Promise<void>>();

    const syncAllowedOrigins = async (candidateUrl: string): Promise<boolean> => {
        let targetOrigin = '';
        try {
            const parsed = new URL(candidateUrl);
            if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
            targetOrigin = parsed.origin;
        } catch {
            return false;
        }

        if (syncedOrigins.has(targetOrigin)) {
            return true;
        }

        const configured = [...extractConfiguredServerUrls(), ...transientServerUrls];
        const matchingUrls: string[] = [];
        let matched = false;
        for (const raw of configured) {
            try {
                const parsed = new URL(raw);
                if (parsed.origin === targetOrigin) {
                    matched = true;
                }
                if (!syncedOrigins.has(parsed.origin)) {
                    matchingUrls.push(raw);
                }
            } catch {
                // Skip malformed URLs
            }
        }

        if (!matched) return false;
        if (matchingUrls.length > 0) {
            let syncTask = pendingSyncs.get(targetOrigin);
            if (!syncTask) {
                syncTask = invokeFn('register_allowed_server_origins', { urls: matchingUrls })
                    .then(() => {
                        for (const raw of matchingUrls) {
                            try {
                                syncedOrigins.add(new URL(raw).origin);
                            } catch {
                                // Ignore
                            }
                        }
                    })
                    .finally(() => {
                        pendingSyncs.delete(targetOrigin);
                    });
                pendingSyncs.set(targetOrigin, syncTask);
            }
            await syncTask;
        }
        return true;
    };

    return async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
        const fullUrl = axios.getUri(config);
        if (!isEnabled() || !(await syncAllowedOrigins(fullUrl))) {
            return fallbackAdapter(config);
        }

        const signal = config.signal as AbortSignal | undefined;
        if (signal?.aborted) {
            throw new AxiosError('canceled', AxiosError.ERR_CANCELED, config);
        }

        const headers = normalizeHeaders(config.headers);
        const bodyBase64 = encodeRequestBody(config.data);
        let raw: ArrayBuffer | TauriProxyResponse | Uint8Array;
        try {
            raw = await raceWithAbort(
                invokeFn<ArrayBuffer | TauriProxyResponse | Uint8Array>('proxy_http_request', {
                    request: {
                        bodyBase64,
                        headers,
                        method: (config.method || 'GET').toUpperCase(),
                        timeoutMs: config.timeout || 15_000,
                        url: fullUrl,
                    },
                }),
                signal,
                config,
            );
        } catch (err) {
            if (axios.isAxiosError(err)) {
                throw err;
            }
            const message = err instanceof Error ? err.message : String(err || 'Network Error');
            throw new AxiosError(message, AxiosError.ERR_NETWORK, config);
        }

        const response: AxiosResponse =
            raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)
                ? decodeBinaryProxyFrame(raw, config)
                : {
                      config,
                      data: decodeProxyResponse(raw, config.responseType),
                      headers: raw.headers,
                      request: {},
                      status: raw.status,
                      statusText: raw.statusText,
                  };

        const validateStatus = config.validateStatus;
        if (validateStatus && !validateStatus(response.status)) {
            throw new AxiosError(
                `Request failed with status code ${response.status}`,
                response.status >= 500 ? AxiosError.ERR_BAD_RESPONSE : AxiosError.ERR_BAD_REQUEST,
                config,
                {},
                response,
            );
        }

        return response;
    };
}

export function decodeBinaryProxyFrame(
    payload: ArrayBuffer | ArrayBufferView,
    config: InternalAxiosRequestConfig,
): AxiosResponse {
    const bytes =
        payload instanceof ArrayBuffer
            ? new Uint8Array(payload)
            : new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength);
    if (bytes.byteLength < 4) {
        throw new Error('Malformed proxy response frame');
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const metaLen = view.getUint32(0, true);
    const bodyOffset = 4 + metaLen;
    if (bodyOffset > bytes.byteLength) {
        throw new Error('Truncated proxy response metadata');
    }
    const meta = JSON.parse(textDecoder.decode(bytes.subarray(4, bodyOffset))) as ProxyFrameMeta;
    const bodyBytes = bytes.subarray(bodyOffset);
    const data = decodeResponseData(bodyBytes, config.responseType, meta.headers['content-type']);
    return {
        config,
        data,
        headers: meta.headers,
        request: {},
        status: meta.status,
        statusText: meta.statusText,
    };
}

export function extractConfiguredServerUrls(): string[] {
    if (typeof localStorage === 'undefined') return [];
    try {
        const raw = localStorage.getItem('store_auth');
        if (!raw) {
            cachedAuthRaw = null;
            cachedAuthUrls = [];
            return cachedAuthUrls;
        }
        if (raw === cachedAuthRaw) {
            return cachedAuthUrls;
        }
        const parsed = JSON.parse(raw) as {
            state?: {
                currentServer?: null | PersistedServerEntry;
                serverList?: Record<string, PersistedServerEntry>;
            };
        };
        const urls = new Set<string>();
        const addEntryUrls = (entry?: null | PersistedServerEntry) => {
            if (entry?.url) urls.add(entry.url);
            if (entry?.remoteUrl) urls.add(entry.remoteUrl);
        };
        addEntryUrls(parsed?.state?.currentServer);
        const list = parsed?.state?.serverList;
        if (list && typeof list === 'object') {
            for (const entry of Object.values(list)) {
                addEntryUrls(entry);
            }
        }
        cachedAuthRaw = raw;
        cachedAuthUrls = [...urls];
        return cachedAuthUrls;
    } catch {
        return [];
    }
}

export function installTauriIgnoreSslAdapter(
    invokeFn: TauriInvokeFn,
    isEnabled: () => boolean,
): void {
    const existing = axios.defaults.adapter;
    const fallback = axios.getAdapter(existing ?? ['xhr', 'fetch', 'http']);
    axios.defaults.adapter = createTauriIgnoreSslAdapter(invokeFn, fallback, isEnabled);
}

function base64ToUint8Array(base64: string): Uint8Array {
    if (!base64) return new Uint8Array(0);
    const binary = atob(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
        out[i] = binary.charCodeAt(i);
    }
    return out;
}

function decodeProxyResponse(res: TauriProxyResponse, responseType: string | undefined): unknown {
    const contentType = res.headers['content-type'];
    if (res.bodyText !== undefined) {
        if (responseType === 'arraybuffer') {
            const bytes = textEncoder.encode(res.bodyText);
            return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        }
        if (responseType === 'blob') {
            return new Blob([res.bodyText], {
                type: contentType || 'text/plain;charset=utf-8',
            });
        }
        return decodeTextPayload(res.bodyText, responseType, contentType);
    }
    const rawBytes = base64ToUint8Array(res.bodyBase64 ?? '');
    return decodeResponseData(rawBytes, responseType, contentType);
}

function decodeResponseData(
    bytes: Uint8Array,
    responseType: string | undefined,
    contentType: string | undefined,
): unknown {
    if (responseType === 'arraybuffer') {
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    }
    if (responseType === 'blob') {
        return new Blob([bytes as BlobPart], {
            type: contentType || 'application/octet-stream',
        });
    }
    const text = textDecoder.decode(bytes);
    return decodeTextPayload(text, responseType, contentType);
}

function decodeTextPayload(
    text: string,
    responseType: string | undefined,
    contentType: string | undefined,
): unknown {
    if (responseType === 'text') {
        return text;
    }
    if (contentType?.includes('application/json') || responseType === 'json' || !responseType) {
        try {
            return JSON.parse(text);
        } catch {
            return text;
        }
    }
    return text;
}

function encodeRequestBody(data: unknown): string | undefined {
    if (data === undefined || data === null) return undefined;
    if (typeof data === 'string') {
        return uint8ArrayToBase64(textEncoder.encode(data));
    }
    if (data instanceof ArrayBuffer) {
        return uint8ArrayToBase64(new Uint8Array(data));
    }
    if (ArrayBuffer.isView(data)) {
        return uint8ArrayToBase64(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    }
    if (typeof data === 'object') {
        return uint8ArrayToBase64(textEncoder.encode(JSON.stringify(data)));
    }
    return undefined;
}

function normalizeHeaders(headers: unknown): Record<string, string> {
    const out: Record<string, string> = {};
    if (!headers || typeof headers !== 'object') return out;
    const raw =
        typeof (headers as { toJSON?: () => Record<string, unknown> }).toJSON === 'function'
            ? (headers as { toJSON: () => Record<string, unknown> }).toJSON()
            : (headers as Record<string, unknown>);
    for (const [k, v] of Object.entries(raw)) {
        if (v !== undefined && v !== null) {
            out[k] = String(v);
        }
    }
    return out;
}

function raceWithAbort<T>(
    promise: Promise<T>,
    signal: AbortSignal | undefined,
    config: InternalAxiosRequestConfig,
): Promise<T> {
    if (!signal) {
        return promise;
    }
    return new Promise<T>((resolve, reject) => {
        const onAbort = () => {
            reject(new AxiosError('canceled', AxiosError.ERR_CANCELED, config));
        };
        if (signal.aborted) {
            onAbort();
            return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
        promise.then(
            (value) => {
                signal.removeEventListener('abort', onAbort);
                resolve(value);
            },
            (err) => {
                signal.removeEventListener('abort', onAbort);
                reject(err);
            },
        );
    });
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
}
