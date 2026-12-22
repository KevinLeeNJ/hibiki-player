import { isAxiosError } from 'axios';

const NETWORK_ERROR_CODES = new Set([
    'EAI_AGAIN',
    'ECONNABORTED',
    'ECONNREFUSED',
    'ECONNRESET',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'ENOTFOUND',
    'ERR_NETWORK',
    'ETIMEDOUT',
]);

const AUTH_ERROR_STATUSES = new Set([40, 401, 403]);

export class ApiNetworkError extends Error {
    readonly code?: string;
    readonly isNetworkError = true;

    constructor(message: string, options?: { cause?: unknown; code?: string }) {
        super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
        this.name = 'ApiNetworkError';
        this.code = options?.code;
    }
}

export class ApiStatusError extends Error {
    readonly status: number;

    constructor(message: string, status: number) {
        super(message);
        this.name = 'ApiStatusError';
        this.status = status;
    }
}

const getErrorStatus = (error: unknown): number | undefined => {
    if (!error || typeof error !== 'object') {
        return undefined;
    }

    if (error instanceof ApiStatusError) {
        return error.status;
    }

    const record = error as { response?: { status?: unknown }; status?: unknown };
    if (typeof record.response?.status === 'number') {
        return record.response.status;
    }

    if (typeof record.status === 'number') {
        return record.status;
    }

    return undefined;
};

const getErrorMessageLower = (error: unknown): string => {
    if (!error || typeof error !== 'object') {
        return '';
    }

    const message = (error as { message?: unknown }).message;
    return typeof message === 'string' ? message.toLowerCase() : '';
};

export const isAuthError = (error: unknown): boolean => {
    const status = getErrorStatus(error);
    if (status !== undefined && AUTH_ERROR_STATUSES.has(status)) {
        return true;
    }

    const messageLower = getErrorMessageLower(error);
    return (
        messageLower.includes('forbidden') ||
        messageLower.includes('unauthorized') ||
        messageLower.includes('not authenticated') ||
        messageLower.includes('wrong username or password')
    );
};

export const isTransientNetworkError = (error: unknown): boolean => {
    if (!error || typeof error !== 'object') {
        return false;
    }

    if (
        error instanceof ApiNetworkError ||
        (error as { isNetworkError?: unknown }).isNetworkError === true
    ) {
        return true;
    }

    if (isAuthError(error)) {
        return false;
    }

    if (isAxiosError(error)) {
        if (!error.response) {
            return true;
        }

        if (error.code && NETWORK_ERROR_CODES.has(error.code)) {
            return true;
        }
    }

    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && NETWORK_ERROR_CODES.has(code)) {
        return true;
    }

    const status = getErrorStatus(error);
    if (status !== undefined && (status === 0 || status === 408 || status >= 500)) {
        return true;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return true;
    }

    const messageLower = getErrorMessageLower(error);
    return (
        messageLower.includes('network') ||
        messageLower.includes('timeout') ||
        messageLower.includes('timed out') ||
        messageLower.includes('failed to fetch') ||
        messageLower.includes('load failed') ||
        messageLower.includes('econnrefused') ||
        messageLower.includes('econnreset') ||
        messageLower.includes('enotfound') ||
        messageLower.includes('invalid subsonic response')
    );
};
