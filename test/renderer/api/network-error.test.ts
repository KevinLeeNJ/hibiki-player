// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import {
    ApiNetworkError,
    ApiStatusError,
    isAuthError,
    isTransientNetworkError,
} from '/@/renderer/api/network-error';

describe('API network and auth error classification', () => {
    it('classifies localized ApiNetworkError as a transient network error', () => {
        const err = new ApiNetworkError('网络错误', { code: 'ERR_NETWORK' });
        expect(isTransientNetworkError(err)).toBe(true);
        expect(isAuthError(err)).toBe(false);
    });

    it('classifies Axios errors without response and 5xx responses as transient network errors', () => {
        const connRefused = {
            code: 'ECONNREFUSED',
            isAxiosError: true,
            message: 'connect ECONNREFUSED',
        };
        const badGateway = {
            isAxiosError: true,
            message: 'Request failed with status code 502',
            response: { status: 502 },
        };

        expect(isTransientNetworkError(connRefused)).toBe(true);
        expect(isAuthError(connRefused)).toBe(false);
        expect(isTransientNetworkError(badGateway)).toBe(true);
        expect(isAuthError(badGateway)).toBe(false);
    });

    it('distinguishes HTTP 5xx from 401/403/Subsonic-40 in ApiStatusError', () => {
        expect(isTransientNetworkError(new ApiStatusError('Failed to get user info', 503))).toBe(
            true,
        );
        expect(isAuthError(new ApiStatusError('Failed to get user info', 503))).toBe(false);

        for (const status of [40, 401, 403]) {
            const err = new ApiStatusError('Failed to get user info', status);
            expect(isAuthError(err)).toBe(true);
            expect(isTransientNetworkError(err)).toBe(false);
        }
    });

    it('treats invalid proxy HTML responses as transient rather than auth errors', () => {
        const err = new Error('Invalid Subsonic response from server');
        expect(isTransientNetworkError(err)).toBe(true);
        expect(isAuthError(err)).toBe(false);
    });
});
