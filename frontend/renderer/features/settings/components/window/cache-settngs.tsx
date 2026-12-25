import { closeAllModals, openModal } from '@mantine/modals';
import { useQueryClient } from '@tanstack/react-query';
import { memo, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { getLyricsService } from '/@/renderer/features/lyrics/api/lyrics-service';
import { clearAudioFeatures } from '/@/renderer/features/player/audio-player/audio-features';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { useGeneralSettings, useSettingsStoreActions } from '/@/renderer/store/settings.store';
import { CoverCacheStats } from '/@/shared/backend/streaming';
import { Button } from '/@/shared/components/button/button';
import { ConfirmModal } from '/@/shared/components/modal/modal';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { toast } from '/@/shared/components/toast/toast';

const MIN_CACHE_MB = 64;
const MAX_CACHE_MB = 10_240;

const browser = isDesktop() ? (getDesktopBridge()?.browser ?? null) : null;
const localSettings = isDesktop() ? (getDesktopBridge()?.localSettings ?? null) : null;

export const CacheSettings = memo(() => {
    const [isClearing, setIsClearing] = useState(false);
    const [stats, setStats] = useState<CoverCacheStats | null>(null);
    const queryClient = useQueryClient();
    const { t } = useTranslation();
    const general = useGeneralSettings();
    const { setSettings } = useSettingsStoreActions();
    const cacheMaxSizeMb = general.cacheMaxSizeMb ?? 512;

    const refreshStats = useCallback(async () => {
        const coverCache = getDesktopBridge()?.hostBridge?.coverCache;
        if (!coverCache) return;
        try {
            setStats(await coverCache.getStats());
        } catch {
            // Stats display is optional if backend is not yet initialized.
        }
    }, []);

    useEffect(() => {
        void refreshStats();
    }, [refreshStats]);

    const handleMaxSizeChange = useCallback(
        async (rawValue: number | string) => {
            const cleaned =
                typeof rawValue === 'number'
                    ? rawValue
                    : Number(
                          String(rawValue)
                              .replace(/[^\d.-]/g, '')
                              .trim(),
                      );
            if (!Number.isFinite(cleaned)) return;
            const clamped = Math.min(MAX_CACHE_MB, Math.max(MIN_CACHE_MB, Math.round(cleaned)));
            setSettings({ general: { cacheMaxSizeMb: clamped } });
            try {
                await localSettings?.set('cover_cache_max_mb', String(clamped));
                await getDesktopBridge()?.hostBridge?.coverCache?.setMaxSize(clamped * 1024 * 1024);
                await refreshStats();
            } catch (error) {
                console.error(error);
                toast.error({ message: (error as Error).message });
            }
        },
        [refreshStats, setSettings],
    );

    const clearCache = useCallback(
        async (full: boolean) => {
            setIsClearing(true);

            try {
                queryClient.clear();
                await getDesktopBridge()?.hostBridge?.serverCache?.clear();

                if (full) {
                    // Hard clear also resets persistent lyrics, metadata & waveform caches so items retry.
                    await clearAudioFeatures();
                    await getLyricsService()?.clearLyricsCache();
                    await getDesktopBridge()?.hostBridge?.metadata?.clearCache();
                    await getDesktopBridge()?.hostBridge?.waveform?.clear?.();
                    if (browser) {
                        await browser.clearCache();
                    }
                    await refreshStats();
                } else {
                    await refreshStats();
                }

                toast.success({
                    message: t('setting.clearCacheSuccess'),
                });
            } catch (error) {
                console.error(error);
                toast.error({ message: (error as Error).message });
            }

            setIsClearing(false);
            closeAllModals();
        },
        [queryClient, refreshStats, t],
    );

    const openResetConfirmModal = (full: boolean) => {
        const key = full ? 'clearCache' : 'clearQueryCache';
        openModal({
            children: (
                <ConfirmModal onConfirm={() => clearCache(full)}>
                    {t(`common.areYouSure`)}
                </ConfirmModal>
            ),
            title: t(`setting.${key}`),
        });
    };

    const handleOpenApplicationDirectory = async () => {
        await getDesktopBridge()?.utils?.openApplicationDirectory();
    };

    const usedMb = stats
        ? (
              (stats.diskBytes + stats.metadataBytes + (stats.serverCacheBytes ?? 0)) /
              (1024 * 1024)
          ).toFixed(1)
        : '0.0';
    const metaCount = (stats?.metadataEntries ?? 0) + (stats?.serverCacheEntries ?? 0);

    const options: SettingOption[] = [
        {
            control: (
                <NumberInput
                    aria-label={t('setting.cacheMaxSize')}
                    defaultValue={cacheMaxSizeMb}
                    key={cacheMaxSizeMb}
                    max={MAX_CACHE_MB}
                    min={MIN_CACHE_MB}
                    onBlur={(e) => {
                        void handleMaxSizeChange(e.currentTarget.value);
                    }}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            void handleMaxSizeChange(e.currentTarget.value);
                        }
                    }}
                    step={64}
                    suffix=" MB"
                    width={140}
                />
            ),
            description: t('setting.cacheMaxSize', {
                context: 'description',
                metaCount,
                used: usedMb,
            }),
            title: t('setting.cacheMaxSize'),
        },
        {
            control: (
                <Button
                    disabled={isClearing}
                    onClick={() => openResetConfirmModal(false)}
                    size="compact-md"
                    variant="default"
                >
                    {t('common.clear')}
                </Button>
            ),
            description: t('setting.clearQueryCache', {
                context: 'description',
            }),
            title: t('setting.clearQueryCache'),
        },
        {
            control: (
                <Button
                    disabled={isClearing}
                    onClick={() => openResetConfirmModal(true)}
                    size="compact-md"
                    variant="default"
                >
                    {t('common.clear')}
                </Button>
            ),
            description: t('setting.clearCache', {
                context: 'description',
            }),
            title: t('setting.clearCache'),
        },
        {
            control: (
                <Button
                    onClick={handleOpenApplicationDirectory}
                    size="compact-md"
                    variant="default"
                >
                    {t('common.openFolder', { postProcess: 'titleCase' })}
                </Button>
            ),
            description: '',
            title: t('action.openApplicationDirectory'),
        },
    ];

    return (
        <SettingsSection
            options={options}
            title={t('page.setting.cache', { postProcess: 'sentenceCase' })}
        />
    );
});
