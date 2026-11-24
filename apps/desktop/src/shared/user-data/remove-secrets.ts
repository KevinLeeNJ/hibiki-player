const SECRET_KEY =
    /password|token|credential|authorization|secret|cookie|api_?key|extraParameters/i;

/** Deep-copy plain data without any property that may hold a secret. */
export const removeSecrets = (value: unknown): unknown => {
    if (Array.isArray(value)) {
        return value.map(removeSecrets);
    }
    if (value === null || typeof value !== 'object') {
        return typeof value === 'function' ? undefined : value;
    }
    return Object.fromEntries(
        Object.entries(value)
            .filter(([key, nested]) => !SECRET_KEY.test(key) && typeof nested !== 'function')
            .map(([key, nested]) => [key, removeSecrets(nested)]),
    );
};

/** Keep the server address without embedded credentials, query or fragment. */
export const stripUrlSecrets = (address: string): string => {
    if (!URL.canParse(address)) {
        return '';
    }
    const url = new URL(address);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return '';
    }
    return `${url.origin}${url.pathname}`.replace(/\/$/, '');
};
