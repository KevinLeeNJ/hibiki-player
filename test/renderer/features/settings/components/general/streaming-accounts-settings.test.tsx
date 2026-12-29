// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    authLogout: vi.fn(),
    authStatus: vi.fn(),
    closeModal: vi.fn(),
    openModal: vi.fn(),
    qrGenerate: vi.fn(),
    qrPoll: vi.fn(),
    toastError: vi.fn(),
    toastSuccess: vi.fn(),
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (k: string) => k }),
}));

vi.mock('@mantine/modals', () => ({
    closeModal: mocks.closeModal,
    openModal: mocks.openModal,
}));

vi.mock('qrcode', () => ({
    default: { toDataURL: vi.fn(async () => 'data:image/png;base64,qr') },
}));

vi.mock('/@/shared/components/toast/toast', () => ({
    toast: { error: mocks.toastError, success: mocks.toastSuccess },
}));

vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        hostBridge: {
            streaming: {
                authLogout: mocks.authLogout,
                authStatus: mocks.authStatus,
                qrGenerate: mocks.qrGenerate,
                qrPoll: mocks.qrPoll,
            },
        },
        runtimeInfo: { host: 'tauri', isWindows: false },
    }),
    isDesktop: () => true,
}));

import { StreamingAccountsSettings } from '/@/renderer/features/settings/components/general/streaming-accounts-settings';

function wrap(ui: React.ReactElement) {
    if (!window.matchMedia) {
        window.matchMedia = () =>
            ({
                addEventListener: () => {},
                addListener: () => {},
                dispatchEvent: () => false,
                matches: false,
                media: '',
                onchange: null,
                removeEventListener: () => {},
                removeListener: () => {},
            }) as MediaQueryList;
    }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <MantineProvider>
            <QueryClientProvider client={client}>{ui}</QueryClientProvider>
        </MantineProvider>,
    );
}

describe('StreamingAccountsSettings', () => {
    afterEach(() => {
        cleanup();
    });

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('shows QQ and WeChat QR buttons for logged-out QQ Music and signs out logged-in NetEase', async () => {
        mocks.authStatus.mockResolvedValue({
            wy: {
                avatarUrl: null,
                isVip: true,
                loggedIn: true,
                platform: 'wy',
                userId: '1',
                username: 'Alice',
                vipLabel: 'VIP',
            },
        });
        mocks.authLogout.mockResolvedValue(undefined);

        wrap(<StreamingAccountsSettings />);
        expect(await screen.findByText('Alice')).toBeTruthy();
        expect(
            screen.getByRole('button', { name: 'setting.streamingAccounts.qqLogin' }),
        ).toBeTruthy();
        expect(
            screen.getByRole('button', { name: 'setting.streamingAccounts.wechatLogin' }),
        ).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'setting.streamingAccounts.logout' }));
        await waitFor(() => expect(mocks.authLogout).toHaveBeenCalledWith('wy'));
    });

    it('opens QR modal when clicking scan button', async () => {
        mocks.authStatus.mockResolvedValue({});
        wrap(<StreamingAccountsSettings />);
        const buttons = await screen.findAllByRole('button', {
            name: 'setting.streamingAccounts.scanQrLogin',
        });
        expect(buttons.length).toBe(3); // wy, kg, bili
        fireEvent.click(buttons[0]);
        expect(mocks.openModal).toHaveBeenCalledTimes(1);
    });
});
