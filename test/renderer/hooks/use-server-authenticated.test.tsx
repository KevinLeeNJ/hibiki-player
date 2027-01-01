// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiNetworkError, ApiStatusError } from '/@/renderer/api/network-error';
import { AppRoute } from '/@/renderer/router/routes';
import { AuthState } from '/@/shared/types/types';

const mocks = vi.hoisted(() => ({
    authenticate: vi.fn(),
    getServerInfo: vi.fn(),
    getUserInfo: vi.fn(),
    navigate: vi.fn(),
    passwordGet: vi.fn(),
    passwordRemove: vi.fn(),
    server: {
        credential: 'u=alice&s=salt&t=tok',
        id: 'srv-1',
        isAdmin: false,
        name: 'Home Navidrome',
        ndCredential: 'jwt-token',
        savePassword: true,
        type: 'navidrome',
        url: 'https://music.example',
        userId: 'u-1',
        username: 'alice',
    },
    setCurrentServer: vi.fn(),
    toastError: vi.fn(),
    updateServer: vi.fn(),
}));

vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        isDesktop: () => true,
    };
});
vi.mock('react-router', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('/@/renderer/api', () => ({
    api: {
        controller: {
            authenticate: (...args: any[]) => mocks.authenticate(...args),
            getUserInfo: (...args: any[]) => mocks.getUserInfo(...args),
        },
    },
}));
vi.mock('/@/renderer/api/controller', () => ({
    controller: {
        getServerInfo: (...args: any[]) => mocks.getServerInfo(...args),
    },
}));
vi.mock('/@/renderer/store', () => ({
    getServerById: (id?: string) => (id === mocks.server.id ? mocks.server : null),
    useAuthStoreActions: () => ({
        setCurrentServer: mocks.setCurrentServer,
        updateServer: mocks.updateServer,
    }),
    useCurrentServerId: () => mocks.server.id,
}));
vi.mock('/@/renderer/utils/logger', () => ({
    logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock('/@/shared/components/toast/toast', () => ({
    toast: { error: (...args: any[]) => mocks.toastError(...args) },
}));

describe('useServerAuthenticated', () => {
    beforeEach(() => {
        (window as any).api = {
            localSettings: {
                passwordGet: (...args: any[]) => mocks.passwordGet(...args),
                passwordRemove: (...args: any[]) => mocks.passwordRemove(...args),
            },
        };
        mocks.authenticate.mockReset();
        mocks.getServerInfo.mockReset();
        mocks.getUserInfo.mockReset();
        mocks.navigate.mockReset();
        mocks.passwordGet.mockReset();
        mocks.passwordRemove.mockReset();
        mocks.setCurrentServer.mockReset();
        mocks.toastError.mockReset();
        mocks.updateServer.mockReset();
        mocks.server.savePassword = true;
    });

    afterEach(() => {
        delete (window as any).api;
        vi.resetModules();
    });

    it.each([false, true])(
        'finishes without advancing timers (saved password retry=%s)',
        async (retry) => {
            if (retry) {
                mocks.getUserInfo.mockRejectedValue(new ApiStatusError('Expired', 401));
                mocks.passwordGet.mockResolvedValue('saved');
                mocks.authenticate.mockResolvedValue({ ...mocks.server, credential: 'renewed' });
            } else {
                mocks.getUserInfo.mockResolvedValue({ isAdmin: true });
            }
            mocks.getServerInfo.mockResolvedValue({ id: mocks.server.id, version: 'new' });
            const { useServerAuthenticated } =
                await import('/@/renderer/hooks/use-server-authenticated');
            vi.useFakeTimers();
            try {
                const { result } = renderHook(() => useServerAuthenticated());
                await act(async () => {
                    await vi.advanceTimersByTimeAsync(0);
                });
                expect(result.current).toBe(AuthState.VALID);
                expect(mocks.getServerInfo).toHaveBeenCalledTimes(1);
                expect(mocks.authenticate).toHaveBeenCalledTimes(retry ? 1 : 0);
                expect(mocks.updateServer).toHaveBeenCalledWith(
                    mocks.server.id,
                    expect.objectContaining({ version: 'new' }),
                );
            } finally {
                vi.useRealTimers();
            }
        },
    );

    it('ignores a stale failure when switching servers', async () => {
        let reject!: (error: Error) => void;
        mocks.getUserInfo.mockReturnValueOnce(
            new Promise((_, fail) => {
                reject = fail;
            }),
        );
        mocks.getUserInfo.mockResolvedValue({ isAdmin: true });
        const { useServerAuthenticated } =
            await import('/@/renderer/hooks/use-server-authenticated');
        const { rerender, result } = renderHook(() => useServerAuthenticated());
        const previous = mocks.server;
        try {
            mocks.server = { ...previous, id: 'srv-2' };
            rerender();
            await waitFor(() => expect(result.current).toBe(AuthState.VALID));
            await act(async () => reject(new ApiStatusError('Expired', 401)));
            expect(result.current).toBe(AuthState.VALID);
            expect(mocks.passwordGet).not.toHaveBeenCalled();
            expect(mocks.setCurrentServer).not.toHaveBeenCalled();
        } finally {
            mocks.server = previous;
        }
    });

    it('preserves credentials and navigates to NO_NETWORK on localized Chinese network error', async () => {
        mocks.getUserInfo.mockRejectedValue(
            new ApiNetworkError('网络错误', { code: 'ERR_NETWORK' }),
        );

        const { useServerAuthenticated } =
            await import('/@/renderer/hooks/use-server-authenticated');
        const { result } = renderHook(() => useServerAuthenticated());

        await waitFor(
            () => {
                expect(result.current).toBe(AuthState.INVALID);
                expect(mocks.navigate).toHaveBeenCalledWith(AppRoute.NO_NETWORK, { replace: true });
            },
            { timeout: 3000 },
        );

        expect(mocks.getUserInfo).toHaveBeenCalledTimes(2);
        expect(mocks.setCurrentServer).not.toHaveBeenCalled();
        expect(mocks.passwordRemove).not.toHaveBeenCalled();
    });

    it('preserves credentials and navigates to NO_NETWORK on 502 server/proxy error', async () => {
        mocks.getUserInfo.mockRejectedValue(new ApiStatusError('Failed to get user info', 502));

        const { useServerAuthenticated } =
            await import('/@/renderer/hooks/use-server-authenticated');
        const { result } = renderHook(() => useServerAuthenticated());

        await waitFor(
            () => {
                expect(result.current).toBe(AuthState.INVALID);
                expect(mocks.navigate).toHaveBeenCalledWith(AppRoute.NO_NETWORK, { replace: true });
            },
            { timeout: 3000 },
        );

        expect(mocks.setCurrentServer).not.toHaveBeenCalled();
        expect(mocks.passwordRemove).not.toHaveBeenCalled();
    });

    it('preserves credentials if saved-password reauthentication fails due to network error', async () => {
        mocks.getUserInfo.mockRejectedValue(new ApiStatusError('Failed to get user info', 401));
        mocks.passwordGet.mockResolvedValue('secret-pw');
        mocks.authenticate.mockRejectedValue(
            new ApiNetworkError('网络错误', { code: 'ERR_NETWORK' }),
        );

        const { useServerAuthenticated } =
            await import('/@/renderer/hooks/use-server-authenticated');
        const { result } = renderHook(() => useServerAuthenticated());

        await waitFor(
            () => {
                expect(result.current).toBe(AuthState.INVALID);
                expect(mocks.navigate).toHaveBeenCalledWith(AppRoute.NO_NETWORK, { replace: true });
            },
            { timeout: 3000 },
        );

        expect(mocks.authenticate).toHaveBeenCalled();
        expect(mocks.setCurrentServer).not.toHaveBeenCalled();
        expect(mocks.passwordRemove).not.toHaveBeenCalled();
    });

    it('clears saved password and logs out only on explicit auth failure', async () => {
        mocks.getUserInfo.mockRejectedValue(new ApiStatusError('Failed to get user info', 401));
        mocks.passwordGet.mockResolvedValue('wrong-pw');
        mocks.authenticate.mockRejectedValue(new ApiStatusError('Unauthorized', 401));

        const { useServerAuthenticated } =
            await import('/@/renderer/hooks/use-server-authenticated');
        const { result } = renderHook(() => useServerAuthenticated());

        await waitFor(
            () => {
                expect(result.current).toBe(AuthState.INVALID);
                expect(mocks.setCurrentServer).toHaveBeenCalledWith(null);
            },
            { timeout: 3000 },
        );

        expect(mocks.passwordRemove).toHaveBeenCalledWith(mocks.server.id);
        expect(mocks.navigate).not.toHaveBeenCalledWith(AppRoute.NO_NETWORK, { replace: true });
    });
});
