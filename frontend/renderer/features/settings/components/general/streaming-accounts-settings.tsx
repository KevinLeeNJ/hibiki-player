import type {
    StreamingAccountPlatform,
    StreamingAccountStatus,
    StreamingQrPollStatus,
} from '/@/shared/backend/streaming';

import { closeModal, openModal } from '@mantine/modals';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { memo, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { BaseImage } from '/@/shared/components/image/image';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { buildLocalCoverCacheUrl } from '/@/shared/utils/cover-cache-url';

export const STREAMING_ACCOUNTS: readonly StreamingAccountPlatform[] = ['wy', 'tx', 'kg', 'bili'];
export const STREAMING_AUTH_QUERY_KEY = ['streaming', 'authStatus'] as const;
const POLL_INTERVAL_MS = 2000;
const QR_MODAL_ID = 'streaming-qr-login';

export function useStreamingAuthStatuses() {
    const streaming = isDesktop() ? getDesktopBridge()?.hostBridge?.streaming : undefined;
    return useQuery<Record<string, StreamingAccountStatus>>({
        enabled: Boolean(streaming),
        queryFn: async () => (await streaming?.authStatus()) ?? {},
        queryKey: STREAMING_AUTH_QUERY_KEY,
        staleTime: 60_000,
    });
}

export const StreamingAccountsSettings = memo(() => {
    const { t } = useTranslation();
    const queryClient = useQueryClient();
    const [busyPlatform, setBusyPlatform] = useState<null | StreamingAccountPlatform>(null);
    const bridge = isDesktop() ? getDesktopBridge() : undefined;
    const streaming = bridge?.hostBridge?.streaming;
    const { data: statuses } = useStreamingAuthStatuses();

    const openQrModal = useCallback(
        (platform: StreamingAccountPlatform, channel?: 'qq' | 'wechat') => {
            openModal({
                centered: true,
                children: (
                    <QrLoginModalBody
                        channel={channel}
                        onSuccess={() => {
                            closeModal(QR_MODAL_ID);
                            void queryClient.invalidateQueries({
                                queryKey: STREAMING_AUTH_QUERY_KEY,
                            });
                            toast.success({
                                message: t('setting.streamingAccounts.loginSuccess', {
                                    platform: t(`setting.onlineSearch.platforms.${platform}`),
                                }),
                            });
                        }}
                        platform={platform}
                    />
                ),
                modalId: QR_MODAL_ID,
                size: 'sm',
                title: t('setting.streamingAccounts.qrModalTitle', {
                    platform: t(`setting.onlineSearch.platforms.${platform}`),
                }),
            });
        },
        [queryClient, t],
    );

    const handleLogout = useCallback(
        async (platform: StreamingAccountPlatform) => {
            const api = getDesktopBridge()?.hostBridge?.streaming;
            if (!api) return;
            setBusyPlatform(platform);
            try {
                await api.authLogout(platform);
                await queryClient.invalidateQueries({ queryKey: STREAMING_AUTH_QUERY_KEY });
                toast.success({ message: t('setting.streamingAccounts.logoutSuccess') });
            } catch (error) {
                toast.error({
                    message: error instanceof Error ? error.message : t('error.genericError'),
                });
            } finally {
                setBusyPlatform(null);
            }
        },
        [queryClient, t],
    );

    if (!streaming) return null;

    const options: SettingOption[] = STREAMING_ACCOUNTS.map((platform) => {
        const auth = statuses?.[platform];
        const label = t(`setting.onlineSearch.platforms.${platform}`);
        const avatarSrc = auth?.avatarUrl
            ? buildLocalCoverCacheUrl(
                  auth.avatarUrl,
                  `account:${platform}:${auth.userId ?? 'me'}`,
                  bridge?.runtimeInfo,
                  'normal',
              )
            : undefined;
        return {
            control: auth?.loggedIn ? (
                <Group gap="sm">
                    {avatarSrc && (
                        <div
                            style={{
                                borderRadius: '50%',
                                height: 28,
                                overflow: 'hidden',
                                width: 28,
                            }}
                        >
                            <BaseImage enableViewport={false} src={avatarSrc} unloaderIcon="user" />
                        </div>
                    )}
                    <Stack gap={0}>
                        <Text fw={500} size="sm">
                            {auth.username || t('setting.streamingAccounts.loggedIn')}
                        </Text>
                        {auth.isVip && (
                            <Text isMuted size="xs">
                                {auth.vipLabel || 'VIP'}
                            </Text>
                        )}
                    </Stack>
                    <Button
                        loading={busyPlatform === platform}
                        onClick={() => void handleLogout(platform)}
                        size="compact-sm"
                        variant="default"
                    >
                        {t('setting.streamingAccounts.logout')}
                    </Button>
                </Group>
            ) : platform === 'tx' ? (
                <Group gap="xs">
                    <Button
                        onClick={() => openQrModal('tx', 'qq')}
                        size="compact-sm"
                        variant="filled"
                    >
                        {t('setting.streamingAccounts.qqLogin')}
                    </Button>
                    <Button
                        onClick={() => openQrModal('tx', 'wechat')}
                        size="compact-sm"
                        variant="default"
                    >
                        {t('setting.streamingAccounts.wechatLogin')}
                    </Button>
                </Group>
            ) : (
                <Button onClick={() => openQrModal(platform)} size="compact-sm" variant="filled">
                    {t('setting.streamingAccounts.scanQrLogin')}
                </Button>
            ),
            description: auth?.loggedIn
                ? t('setting.streamingAccounts.memberHint')
                : t('setting.streamingAccounts.guestHint'),
            title: label,
        };
    });

    return (
        <SettingsSection
            options={options}
            sectionId="online-accounts"
            title={t('setting.streamingAccounts.sectionTitle')}
        />
    );
});

function QrLoginModalBody({
    channel,
    onSuccess,
    platform,
}: {
    channel?: 'qq' | 'wechat';
    onSuccess: () => void;
    platform: StreamingAccountPlatform;
}) {
    const { t } = useTranslation();
    const [qrImage, setQrImage] = useState<null | string>(null);
    const [qrcodeKey, setQrcodeKey] = useState<null | string>(null);
    const [status, setStatus] = useState<StreamingQrPollStatus>('waiting');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<null | string>(null);

    const loadQr = useCallback(async () => {
        const api = getDesktopBridge()?.hostBridge?.streaming;
        if (!api) return;
        setLoading(true);
        setError(null);
        setQrImage(null);
        setQrcodeKey(null);
        setStatus('waiting');
        try {
            const gen = await api.qrGenerate(platform, channel);
            const img =
                gen.imageBase64 ?? (await QRCode.toDataURL(gen.url, { margin: 2, width: 220 }));
            setQrImage(img);
            setQrcodeKey(gen.qrcodeKey);
        } catch (err) {
            setError(err instanceof Error ? err.message : t('setting.streamingAccounts.qrError'));
        } finally {
            setLoading(false);
        }
    }, [channel, platform, t]);

    useEffect(() => {
        void loadQr();
    }, [loadQr]);

    useEffect(() => {
        if (!qrcodeKey || status === 'expired' || status === 'confirmed') return undefined;
        const api = getDesktopBridge()?.hostBridge?.streaming;
        if (!api) return undefined;
        let cancelled = false;
        const timer = window.setInterval(() => {
            void api
                .qrPoll(platform, qrcodeKey)
                .then((res) => {
                    if (cancelled) return;
                    setStatus(res.status);
                    if (res.status === 'confirmed') onSuccess();
                })
                .catch((err) => {
                    if (cancelled) return;
                    window.clearInterval(timer);
                    setError(
                        err instanceof Error ? err.message : t('setting.streamingAccounts.qrError'),
                    );
                });
        }, POLL_INTERVAL_MS);
        return () => {
            cancelled = true;
            window.clearInterval(timer);
        };
    }, [onSuccess, platform, qrcodeKey, status, t]);

    return (
        <Stack align="center" gap="md">
            {loading ? (
                <Spinner />
            ) : qrImage ? (
                <img alt={platform} height={220} src={qrImage} width={220} />
            ) : null}
            <Text isMuted={!error} size="sm">
                {error || t(`setting.streamingAccounts.qr_${status}`)}
            </Text>
            {(status === 'expired' || error) && (
                <Button onClick={() => void loadQr()} size="compact-sm">
                    {t('setting.streamingAccounts.qrRefresh')}
                </Button>
            )}
        </Stack>
    );
}
