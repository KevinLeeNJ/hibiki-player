// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import { shouldRetryQuery } from '/@/renderer/lib/react-query';
import { getServerUrl, normalizeServerUrl } from '/@/renderer/utils/normalize-server-url';
import { ServerType } from '/@/shared/types/domain-types';

const axiosMock = vi.hoisted(() => ({
    post: vi.fn(),
    request: vi.fn(),
    responseRejected: null as ((error: any) => Promise<any>) | null,
}));

vi.mock('axios', async (importOriginal) => {
    const actual = await importOriginal<typeof import('axios')>();
    return {
        ...actual,
        default: {
            ...actual.default,
            create: () => ({
                defaults: {},
                interceptors: {
                    response: {
                        use: (_ok: any, err: (error: any) => Promise<any>) => {
                            axiosMock.responseRejected = err;
                        },
                    },
                },
                request: axiosMock.request,
            }),
            isAxiosError: (e: any) => Boolean(e?.isAxiosError),
            isCancel: (e: any) => e?.code === 'ERR_CANCELED',
            post: (...args: any[]) => axiosMock.post(...args),
        },
        isAxiosError: (e: any) => Boolean(e?.isAxiosError),
    };
});

vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        isDesktop: () => true,
    };
});
vi.mock('/@/i18n/i18n', () => ({ default: { on: vi.fn(), t: (k: string) => k } }));
vi.mock('/@/renderer/api/response-validation', () => ({ validateResponse: vi.fn() }));
vi.mock('/@/renderer/api/utils', () => ({ authenticationFailure: vi.fn() }));
vi.mock('/@/renderer/utils/logger', () => ({ logger: { debug: vi.fn(), warn: vi.fn() } }));
vi.mock('/@/shared/components/toast/toast', () => ({ toast: { error: vi.fn() } }));

describe('Step 3 protocol and weak-network hardening', () => {
    it('bounds React Query retries and skips 4xx and cancelled requests', () => {
        expect(shouldRetryQuery(0, { code: 'ERR_CANCELED', name: 'CanceledError' })).toBe(false);
        expect(shouldRetryQuery(0, { response: { status: 404 } })).toBe(false);
        expect(shouldRetryQuery(0, { response: { status: 401 } })).toBe(false);
        expect(shouldRetryQuery(0, { response: { status: 503 } })).toBe(true);
        expect(shouldRetryQuery(1, { code: 'ERR_NETWORK' })).toBe(true);
        expect(shouldRetryQuery(2, { code: 'ERR_NETWORK' })).toBe(false);
    });

    it('normalizes trailing slashes and resolves remoteUrl when preferRemoteUrl is enabled', () => {
        expect(normalizeServerUrl('  https://music.example/sub///  ')).toBe(
            'https://music.example/sub',
        );

        const server = {
            credential: 'u=a',
            id: 's1',
            name: 'Test',
            preferRemoteUrl: true,
            remoteUrl: 'https://remote.example/music//',
            type: ServerType.NAVIDROME,
            url: 'http://192.168.1.10:4533/',
            userId: '1',
            username: 'a',
        };
        expect(getServerUrl(server)).toBe('https://remote.example/music');
        expect(getServerUrl({ ...server, preferRemoteUrl: false })).toBe(
            'http://192.168.1.10:4533',
        );
    });

    it('parses Subsonic credentials safely when username or password contains equals signs', async () => {
        vi.doMock('/@/renderer/store', () => ({
            useAuthStore: { getState: () => ({ currentServer: null }) },
            useSettingsStore: { getState: () => ({}) },
        }));
        vi.resetModules();
        const { parseSubsonicCredentialParams } =
            await import('/@/renderer/api/subsonic/subsonic-api');

        expect(parseSubsonicCredentialParams('u=user%3Da&s=salt123&t=tok456', 'user%3Da')).toEqual({
            s: 'salt123',
            t: 'tok456',
            u: 'user=a',
        });

        expect(parseSubsonicCredentialParams('u=a&p=p%3D1%262', 'bad%ZZ')).toEqual({
            p: 'p=1&2',
            u: 'bad%ZZ',
        });
    });

    it('deduplicates concurrent Navidrome 401 refreshes and updates Authorization header on retry', async () => {
        const updateServer = vi.fn();
        const server = {
            credential: 'u=alice&s=old&t=old',
            id: 'nd-1',
            name: 'ND',
            ndCredential: 'old-jwt',
            savePassword: true,
            type: ServerType.NAVIDROME,
            url: 'https://nd.example/',
            userId: '1',
            username: 'alice',
        };

        vi.doMock('/@/renderer/store', () => ({
            useAuthStore: {
                getState: () => ({
                    actions: { setCurrentServer: vi.fn(), updateServer },
                    currentServer: server,
                }),
            },
            useSettingsStore: { getState: () => ({}) },
        }));

        vi.stubGlobal('window', {
            api: {
                localSettings: {
                    passwordGet: vi.fn(async () => 'secret-pw'),
                },
            },
        });
        vi.resetModules();

        await import('/@/renderer/api/navidrome/navidrome-api');

        let resolveLogin!: (v: any) => void;
        axiosMock.post = vi.fn(
            () =>
                new Promise((resolve) => {
                    resolveLogin = resolve;
                }),
        );
        axiosMock.request.mockResolvedValue({ data: { ok: true }, headers: {}, status: 200 });

        const make401 = (url: string) => ({
            config: { _serverId: 'nd-1', headers: { 'x-nd-authorization': 'Bearer old-jwt' }, url },
            isAxiosError: true,
            response: { status: 401 },
        });

        const err1 = axiosMock.responseRejected!(make401('https://nd.example/api/song'));
        const err2 = axiosMock.responseRejected!(make401('https://nd.example/api/album'));

        await vi.waitFor(() => expect(axiosMock.post).toHaveBeenCalledTimes(1));
        resolveLogin({
            data: { subsonicSalt: 'ns', subsonicToken: 'nt', token: 'fresh-jwt' },
            status: 200,
        });

        await Promise.all([err1, err2]);
        expect(axiosMock.request).toHaveBeenCalledTimes(2);
        for (const [cfg] of axiosMock.request.mock.calls) {
            expect(cfg.headers['x-nd-authorization']).toBe('Bearer fresh-jwt');
            expect(cfg._authRetried).toBe(true);
        }

        vi.unstubAllGlobals();
    });

    it('preserves credentials when Navidrome 401 token refresh fails with a transient network or 5xx error', async () => {
        const server = {
            credential: 'u=alice&s=old&t=old',
            id: 'nd-1',
            name: 'ND',
            ndCredential: 'old-jwt',
            savePassword: true,
            type: ServerType.NAVIDROME,
            url: 'https://nd.example/',
            userId: '1',
            username: 'alice',
        };

        const { authenticationFailure } = await import('/@/renderer/api/utils');
        vi.mocked(authenticationFailure).mockClear();

        vi.doMock('/@/renderer/store', () => ({
            useAuthStore: {
                getState: () => ({
                    actions: { setCurrentServer: vi.fn(), updateServer: vi.fn() },
                    currentServer: server,
                }),
            },
            useSettingsStore: { getState: () => ({}) },
        }));

        vi.stubGlobal('window', {
            api: {
                localSettings: {
                    passwordGet: vi.fn(async () => 'secret-pw'),
                },
            },
        });
        vi.resetModules();

        await import('/@/renderer/api/navidrome/navidrome-api');

        axiosMock.post = vi.fn().mockRejectedValue({
            code: 'ECONNREFUSED',
            isAxiosError: true,
            message: 'connect ECONNREFUSED',
        });

        await expect(
            axiosMock.responseRejected!({
                config: {
                    _serverId: 'nd-1',
                    headers: { 'x-nd-authorization': 'Bearer old-jwt' },
                    url: 'https://nd.example/api/song',
                },
                isAxiosError: true,
                response: { status: 401 },
            }),
        ).rejects.toMatchObject({ code: 'ECONNREFUSED' });

        expect(authenticationFailure).not.toHaveBeenCalled();

        vi.unstubAllGlobals();
    });
});
