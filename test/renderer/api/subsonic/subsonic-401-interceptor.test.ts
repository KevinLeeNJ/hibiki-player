// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
    authenticationFailure: vi.fn(),
    authState: {
        currentServer: null as null | { credential?: string; id: string },
    },
    errorInterceptor: undefined as ((error: unknown) => Promise<never>) | undefined,
}));

vi.mock('axios', () => ({
    default: {
        create: () => ({
            defaults: {},
            interceptors: {
                response: {
                    use: (
                        _onFulfilled: unknown,
                        onRejected: (error: unknown) => Promise<never>,
                    ) => {
                        hoisted.errorInterceptor = onRejected;
                    },
                },
            },
            request: vi.fn(),
        }),
        isAxiosError: () => false,
    },
    isAxiosError: () => false,
}));

vi.mock('/@/i18n/i18n', () => ({
    default: { on: vi.fn(), t: (key: string) => key },
    detectInitialLanguage: () => 'en',
}));

vi.mock('/@/renderer/store', () => ({
    useAuthStore: { getState: () => hoisted.authState },
}));

vi.mock('/@/renderer/api/utils', () => ({
    authenticationFailure: hoisted.authenticationFailure,
}));

vi.mock('/@/shared/components/toast/toast', () => ({
    toast: { error: vi.fn() },
}));

// Import after mocks so the response interceptor registers into `hoisted.errorInterceptor`.
import '/@/renderer/api/subsonic/subsonic-api';

describe('Subsonic HTTP 401 response interceptor (P1-24)', () => {
    beforeEach(() => {
        hoisted.authenticationFailure.mockReset();
        hoisted.authState.currentServer = {
            credential: 'u=alice&s=salt&t=token',
            id: 'srv-1',
        };
    });

    it('triggers authenticationFailure on HTTP 401 for the active server', async () => {
        const error = {
            config: { _serverId: 'srv-1' },
            response: { status: 401 },
        };

        await expect(hoisted.errorInterceptor?.(error)).rejects.toBe(error);
        expect(hoisted.authenticationFailure).toHaveBeenCalledOnce();
        expect(hoisted.authenticationFailure).toHaveBeenCalledWith(hoisted.authState.currentServer);
    });

    it('does not trigger authenticationFailure for a different server or non-401 error', async () => {
        const otherServerError = {
            config: { _serverId: 'srv-2' },
            response: { status: 401 },
        };
        await expect(hoisted.errorInterceptor?.(otherServerError)).rejects.toBe(otherServerError);

        const serverError = {
            config: { _serverId: 'srv-1' },
            response: { status: 500 },
        };
        await expect(hoisted.errorInterceptor?.(serverError)).rejects.toBe(serverError);

        expect(hoisted.authenticationFailure).not.toHaveBeenCalled();
    });
});
