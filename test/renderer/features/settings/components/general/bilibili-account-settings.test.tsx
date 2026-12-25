// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    biliAuthLogout: vi.fn(),
    biliAuthStatus: vi.fn(),
    biliQrGenerate: vi.fn(),
    biliQrPoll: vi.fn(),
    closeModal: vi.fn(),
    openModal: vi.fn(),
    toastSuccess: vi.fn(),
    toDataURL: vi.fn(),
}));

let modalRoot: HTMLElement | null = null;
let renderModal: (() => void) | null = null;
let currentModal: null | { children: React.ReactNode; title: string } = null;

vi.mock('@mantine/modals', () => ({
    closeModal: (id: string) => {
        mocks.closeModal(id);
        currentModal = null;
        renderModal?.();
    },
    openModal: (opts: { children: React.ReactNode; modalId: string; title: string }) => {
        mocks.openModal(opts);
        currentModal = { children: opts.children, title: opts.title };
        renderModal?.();
    },
}));
vi.mock('qrcode', () => ({
    default: { toDataURL: mocks.toDataURL },
}));
const stableT = (k: string) => k;
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: stableT }),
}));
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({
        options,
        title,
    }: {
        options: Array<{ control: React.ReactNode; description: string; title: string }>;
        title: string;
    }) => (
        <section>
            <h2>{title}</h2>
            {options.map((opt) => (
                <div key={opt.title}>
                    <div>{opt.title}</div>
                    <div>{opt.description}</div>
                    <div>{opt.control}</div>
                </div>
            ))}
        </section>
    ),
}));
vi.mock('/@/renderer/store', () => ({
    useOnlineSearchSettings: () => ({
        enabled: true,
        platforms: ['wy', 'tx', 'kg', 'kw', 'mg', 'bili'],
    }),
    useSettingsStoreActions: () => ({ setSettings: vi.fn() }),
}));
vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        hostBridge: {
            streaming: {
                biliAuthLogout: mocks.biliAuthLogout,
                biliAuthStatus: mocks.biliAuthStatus,
                biliQrGenerate: mocks.biliQrGenerate,
                biliQrPoll: mocks.biliQrPoll,
            },
        },
        runtimeInfo: { host: 'tauri', isWindows: true },
    }),
    isDesktop: () => true,
}));
vi.mock('/@/shared/components/button/button', () => ({
    Button: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => (
        <button onClick={onClick} type="button">
            {children}
        </button>
    ),
}));
vi.mock('/@/shared/components/group/group', () => ({
    Group: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('/@/shared/components/image/image', () => ({
    BaseImage: ({ src }: { src?: string }) => <img alt="" src={src} />,
}));
vi.mock('/@/shared/components/spinner/spinner', () => ({
    Spinner: () => <div>loading</div>,
}));
vi.mock('/@/shared/components/stack/stack', () => ({
    Stack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('/@/shared/components/text/text', () => ({
    Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));
vi.mock('/@/shared/components/toast/toast', () => ({
    toast: { success: mocks.toastSuccess },
}));

import { useEffect, useState } from 'react';

import { BilibiliAccountSettings } from '/@/renderer/features/settings/components/general/bilibili-account-settings';

function ModalHost() {
    const [, bump] = useState(0);
    useEffect(() => {
        renderModal = () => bump((v) => v + 1);
        return () => {
            renderModal = null;
        };
    }, []);
    return currentModal ? (
        <div
            ref={(el) => {
                modalRoot = el;
            }}
            role="dialog"
        >
            <h3>{currentModal.title}</h3>
            {currentModal.children}
        </div>
    ) : null;
}

function renderSettings() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={qc}>
            <BilibiliAccountSettings />
            <ModalHost />
        </QueryClientProvider>,
    );
}

describe('BilibiliAccountSettings', () => {
    afterEach(() => {
        vi.useRealTimers();
        currentModal = null;
        modalRoot = null;
        renderModal = null;
        cleanup();
        mocks.biliAuthLogout.mockReset();
        mocks.biliAuthStatus.mockReset();
        mocks.biliQrGenerate.mockReset();
        mocks.biliQrPoll.mockReset();
        mocks.closeModal.mockReset();
        mocks.openModal.mockReset();
        mocks.toDataURL.mockReset();
        mocks.toastSuccess.mockReset();
    });

    it('opens QR login via @mantine/modals and completes waiting -> scanned -> confirmed', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        mocks.biliAuthStatus.mockResolvedValue({
            avatarUrl: null,
            isVip: false,
            loggedIn: false,
            mid: null,
            username: null,
            vipLabel: null,
        });
        mocks.biliQrGenerate.mockResolvedValue({
            qrcodeKey: 'key-1',
            url: 'https://passport.bilibili.com/h5-app/passport/login/scan?navhide=1',
        });
        mocks.toDataURL.mockResolvedValue('data:image/png;base64,qr');
        mocks.biliQrPoll
            .mockResolvedValueOnce({ auth: null, message: '', status: 'scanned' })
            .mockResolvedValueOnce({
                auth: {
                    avatarUrl: null,
                    isVip: true,
                    loggedIn: true,
                    mid: 42,
                    username: 'VipUser',
                    vipLabel: '年度大会员',
                },
                message: '',
                status: 'confirmed',
            });

        renderSettings();

        await waitFor(() => {
            expect(screen.getByText('setting.bilibiliAccount.guestQualityHint')).toBeTruthy();
        });

        fireEvent.click(
            screen.getByRole('button', { name: 'setting.bilibiliAccount.scanQrLogin' }),
        );

        await waitFor(() => {
            expect(mocks.openModal).toHaveBeenCalledWith(
                expect.objectContaining({
                    centered: true,
                    modalId: 'bilibili-qr-login',
                }),
            );
            expect(modalRoot).toBeTruthy();
            expect(screen.getByText('setting.bilibiliAccount.qrWaiting')).toBeTruthy();
        });

        await act(async () => {
            await vi.advanceTimersByTimeAsync(2100);
        });
        expect(screen.getByText('setting.bilibiliAccount.qrScanned')).toBeTruthy();

        await act(async () => {
            await vi.advanceTimersByTimeAsync(2100);
        });
        await waitFor(() => {
            expect(mocks.closeModal).toHaveBeenCalledWith('bilibili-qr-login');
            expect(mocks.toastSuccess).toHaveBeenCalledWith({
                message: 'setting.bilibiliAccount.loginSuccess',
            });
            expect(screen.queryByRole('dialog')).toBeNull();
        });
    });

    it('shows refresh button when QR code expires', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        mocks.biliAuthStatus.mockResolvedValue({
            avatarUrl: null,
            isVip: false,
            loggedIn: false,
            mid: null,
            username: null,
            vipLabel: null,
        });
        mocks.biliQrGenerate
            .mockResolvedValueOnce({ qrcodeKey: 'k1', url: 'https://bili/qr1' })
            .mockResolvedValueOnce({ qrcodeKey: 'k2', url: 'https://bili/qr2' });
        mocks.toDataURL.mockResolvedValue('data:image/png;base64,qr');
        mocks.biliQrPoll.mockResolvedValueOnce({ auth: null, message: '', status: 'expired' });

        renderSettings();

        fireEvent.click(
            await screen.findByRole('button', { name: 'setting.bilibiliAccount.scanQrLogin' }),
        );
        await waitFor(() => {
            expect(mocks.biliQrGenerate).toHaveBeenCalledTimes(1);
        });

        await act(async () => {
            await vi.advanceTimersByTimeAsync(2100);
        });

        const refreshBtn = await screen.findByRole('button', {
            name: 'setting.bilibiliAccount.qrRefresh',
        });
        fireEvent.click(refreshBtn);
        await waitFor(() => {
            expect(mocks.biliQrGenerate).toHaveBeenCalledTimes(2);
        });
    });

    it('displays VIP account info and supports sign out', async () => {
        mocks.biliAuthStatus.mockResolvedValue({
            avatarUrl: 'https://i0.hdslb.com/bfs/face/avatar.jpg',
            isVip: true,
            loggedIn: true,
            mid: 42,
            username: 'VipUser',
            vipLabel: '年度大会员',
        });
        mocks.biliAuthLogout.mockResolvedValue(undefined);

        renderSettings();

        await waitFor(() => {
            expect(screen.getByText('VipUser')).toBeTruthy();
            expect(screen.getByText('年度大会员')).toBeTruthy();
            expect(screen.getByText('setting.bilibiliAccount.vipQualityHint')).toBeTruthy();
        });

        fireEvent.click(screen.getByRole('button', { name: 'setting.bilibiliAccount.logout' }));
        await waitFor(() => {
            expect(mocks.biliAuthLogout).toHaveBeenCalledTimes(1);
            expect(mocks.toastSuccess).toHaveBeenCalledWith({
                message: 'setting.bilibiliAccount.logoutSuccess',
            });
        });
    });
});
