import { closeAllModals, openModal } from '@mantine/modals';
import { useQueryClient } from '@tanstack/react-query';
import { memo, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { getLyricsService } from '/@/renderer/features/lyrics/api/lyrics-service';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { Button } from '/@/shared/components/button/button';
import { ConfirmModal } from '/@/shared/components/modal/modal';
import { toast } from '/@/shared/components/toast/toast';

const browser = isDesktop() ? (getDesktopBridge()?.browser ?? null) : null;

export const CacheSettings = memo(() => {
    const [isClearing, setIsClearing] = useState(false);
    const queryClient = useQueryClient();
    const { t } = useTranslation();

    const clearCache = useCallback(
        async (full: boolean) => {
            setIsClearing(true);

            try {
                queryClient.clear();

                if (full) {
                    // Hard clear also resets the persistent lyrics cache (and its cascade failure
                    // counts) so songs retry word-level matching. Soft clear leaves lyrics intact.
                    await getLyricsService()?.clearLyricsCache();
                    if (browser) {
                        await browser.clearCache();
                    }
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
        [queryClient, t],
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
        if (isDesktop() && getDesktopBridge()?.utils) {
            await getDesktopBridge()!.utils.openApplicationDirectory();
        }
    };

    const options: SettingOption[] = [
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
            isHidden: !browser,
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
            isHidden: !isDesktop(),
            title: t('action.openApplicationDirectory'),
        },
    ];

    return <SettingsSection options={options} title={t('page.setting.cache')} />;
});
