import { closeModal, openModal } from '@mantine/modals';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { memo, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { LinkageNotice } from '/@/renderer/features/settings/components/primitives/linkage-notice';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { useOnlineSearchSettings, useSettingsStoreActions } from '/@/renderer/store';
import { BilibiliAuthStatus, BilibiliQrPollStatus } from '/@/shared/backend/streaming';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { BaseImage } from '/@/shared/components/image/image';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { buildLocalCoverCacheUrl } from '/@/shared/utils/cover-cache-url';

const POLL_INTERVAL_MS = 2000;
const AUTH_QUERY_KEY = ['streaming', 'biliAuthStatus'] as const;
const QR_MODAL_ID = 'bilibili-qr-login';

export const BilibiliAccountSettings = memo(() => {
    const { t } = useTranslation();
    const queryClient = useQueryClient();
    const [logoutPending, setLogoutPending] = useState(false);

    const onlineSearch = useOnlineSearchSettings();
    const { setSettings } = useSettingsStoreActions();
    const bridge = isDesktop() ? getDesktopBridge() : undefined;
    const streaming = bridge?.hostBridge?.streaming;
    const biliEnabled = onlineSearch.enabled && onlineSearch.platforms.includes('bili');

    const { data: auth } = useQuery<BilibiliAuthStatus>({
        enabled: Boolean(streaming && biliEnabled),
        queryFn: async () =>
            (await streaming?.biliAuthStatus()) ?? {
                avatarUrl: null,
                isVip: false,
                loggedIn: false,
                mid: null,
                username: null,
                vipLabel: null,
            },
        queryKey: AUTH_QUERY_KEY,
        staleTime: 1000 * 60,
    });

    const handleOpenQrModal = useCallback(() => {
        openModal({
            centered: true,
            children: (
                <BilibiliQrLoginModalBody
                    onSuccess={() => {
                        closeModal(QR_MODAL_ID);
                        void queryClient.invalidateQueries({ queryKey: AUTH_QUERY_KEY });
                        toast.success({ message: t('setting.bilibiliAccount.loginSuccess') });
                    }}
                />
            ),
            modalId: QR_MODAL_ID,
            size: 'sm',
            title: t('setting.bilibiliAccount.qrModalTitle'),
        });
    }, [queryClient, t]);

    const handleLogout = useCallback(async () => {
        const api = getDesktopBridge()?.hostBridge?.streaming;
        if (!api) return;
        setLogoutPending(true);
        try {
            await api.biliAuthLogout();
            await queryClient.invalidateQueries({ queryKey: AUTH_QUERY_KEY });
            toast.success({ message: t('setting.bilibiliAccount.logoutSuccess') });
        } catch (error) {
            toast.error({
                message: error instanceof Error ? error.message : t('error.genericError'),
            });
        } finally {
            setLogoutPending(false);
        }
    }, [queryClient, t]);

    if (!streaming) {
        return null;
    }

    if (!biliEnabled) {
        return (
            <SettingsSection
                extra={
                    <LinkageNotice
                        actionLabel={t('linkage.enableBilibili')}
                        message={t('linkage.bilibiliNeedsPlatform')}
                        onAction={() =>
                            setSettings({
                                onlineSearch: {
                                    ...onlineSearch,
                                    enabled: true,
                                    platforms: onlineSearch.platforms.includes('bili')
                                        ? onlineSearch.platforms
                                        : [...onlineSearch.platforms, 'bili'],
                                },
                            })
                        }
                    />
                }
                options={[
                    {
                        control: (
                            <Button disabled size="compact-sm" variant="filled">
                                {t('setting.bilibiliAccount.qrLogin')}
                            </Button>
                        ),
                        description: t('linkage.bilibiliNeedsPlatform'),
                        title: t('setting.bilibiliAccount.account'),
                    },
                ]}
                sectionId="online-bilibili"
                title={t('setting.bilibiliAccount.sectionTitle')}
            />
        );
    }

    const avatarSrc = auth?.avatarUrl
        ? buildLocalCoverCacheUrl(
              auth.avatarUrl,
              `bili:avatar:${auth.mid ?? 'me'}`,
              bridge?.runtimeInfo,
              'normal',
          )
        : undefined;

    const options: SettingOption[] = [
        {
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
                            {auth.username || t('setting.bilibiliAccount.loggedIn')}
                        </Text>
                        {auth.isVip && auth.vipLabel && (
                            <Text isMuted size="xs">
                                {auth.vipLabel}
                            </Text>
                        )}
                    </Stack>
                    <Button
                        loading={logoutPending}
                        onClick={() => void handleLogout()}
                        size="compact-sm"
                        variant="default"
                    >
                        {t('setting.bilibiliAccount.logout')}
                    </Button>
                </Group>
            ) : (
                <Button onClick={handleOpenQrModal} size="compact-sm" variant="filled">
                    {t('setting.bilibiliAccount.scanQrLogin')}
                </Button>
            ),
            description: t(qualityDescriptionKey(auth)),
            title: t('setting.bilibiliAccount.title'),
        },
    ];

    return <SettingsSection options={options} title={t('setting.bilibiliAccount.sectionTitle')} />;
});

function BilibiliQrLoginModalBody({ onSuccess }: { onSuccess: () => void }) {
    const { t } = useTranslation();
    const [qrDataUrl, setQrDataUrl] = useState<null | string>(null);
    const [qrcodeKey, setQrcodeKey] = useState<null | string>(null);
    const [pollStatus, setPollStatus] = useState<BilibiliQrPollStatus>('waiting');
    const [qrLoading, setQrLoading] = useState(false);
    const [qrError, setQrError] = useState<null | string>(null);

    const loadQrCode = useCallback(async () => {
        const api = getDesktopBridge()?.hostBridge?.streaming;
        if (!api) return;
        setQrLoading(true);
        setQrError(null);
        setQrDataUrl(null);
        setQrcodeKey(null);
        setPollStatus('waiting');
        try {
            const generated = await api.biliQrGenerate();
            const dataUrl = await QRCode.toDataURL(generated.url, { margin: 2, width: 220 });
            setQrDataUrl(dataUrl);
            setQrcodeKey(generated.qrcodeKey);
        } catch (error) {
            setQrError(
                error instanceof Error ? error.message : t('setting.bilibiliAccount.qrError'),
            );
        } finally {
            setQrLoading(false);
        }
    }, [t]);

    useEffect(() => {
        void loadQrCode();
    }, [loadQrCode]);

    useEffect(() => {
        if (!qrcodeKey) return undefined;
        if (pollStatus === 'expired' || pollStatus === 'confirmed') return undefined;
        const api = getDesktopBridge()?.hostBridge?.streaming;
        if (!api) return undefined;

        let cancelled = false;
        const timer = window.setInterval(() => {
            void (async () => {
                try {
                    const result = await api.biliQrPoll(qrcodeKey);
                    if (cancelled) return;
                    setPollStatus(result.status);
                    if (result.status === 'confirmed') {
                        onSuccess();
                    }
                } catch (error) {
                    if (cancelled) return;
                    window.clearInterval(timer);
                    setQrError(
                        error instanceof Error
                            ? error.message
                            : t('setting.bilibiliAccount.qrError'),
                    );
                }
            })();
        }, POLL_INTERVAL_MS);

        return () => {
            cancelled = true;
            window.clearInterval(timer);
        };
    }, [qrcodeKey, pollStatus, onSuccess, t]);

    return (
        <Stack align="center" gap="md">
            {qrLoading ? (
                <Spinner />
            ) : qrDataUrl ? (
                <img
                    alt={t('setting.bilibiliAccount.qrModalTitle')}
                    height={220}
                    src={qrDataUrl}
                    width={220}
                />
            ) : null}
            {qrError ? (
                <Text size="sm">{qrError}</Text>
            ) : (
                <Text isMuted size="sm">
                    {t(qrStatusKey(pollStatus))}
                </Text>
            )}
            {(pollStatus === 'expired' || qrError) && (
                <Button onClick={() => void loadQrCode()} size="compact-sm">
                    {t('setting.bilibiliAccount.qrRefresh')}
                </Button>
            )}
        </Stack>
    );
}

function qrStatusKey(status: BilibiliQrPollStatus): string {
    switch (status) {
        case 'confirmed':
            return 'setting.bilibiliAccount.loginSuccess';
        case 'expired':
            return 'setting.bilibiliAccount.qrExpired';
        case 'scanned':
            return 'setting.bilibiliAccount.qrScanned';
        case 'waiting':
        default:
            return 'setting.bilibiliAccount.qrWaiting';
    }
}

function qualityDescriptionKey(auth: BilibiliAuthStatus | undefined): string {
    if (!auth?.loggedIn) {
        return 'setting.bilibiliAccount.guestQualityHint';
    }
    return auth.isVip
        ? 'setting.bilibiliAccount.vipQualityHint'
        : 'setting.bilibiliAccount.memberQualityHint';
}
