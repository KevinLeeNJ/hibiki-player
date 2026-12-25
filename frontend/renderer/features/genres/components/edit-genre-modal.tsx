import { closeAllModals, openModal } from '@mantine/modals';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { queryKeys } from '/@/renderer/api/query-keys';
import {
    getTrackClassification,
    removeClassificationsOptimistic,
    setManualClassificationsOptimistic,
} from '/@/renderer/features/recommendation/classification-store';
import { useGenreLabel } from '/@/renderer/hooks/use-genre-label';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { Badge } from '/@/shared/components/badge/badge';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Select } from '/@/shared/components/select/select';
import { Stack } from '/@/shared/components/stack/stack';
import { toast } from '/@/shared/components/toast/toast';
import { getParentGenres, getSubGenres } from '/@/shared/utils/canonical-genre';

interface EditGenreModalProps {
    libraryId: string;
    trackIds: string[];
}

export function openEditGenreModal(libraryId: string, trackIds: string[], title: string): void {
    if (!libraryId || trackIds.length === 0) return;
    openModal({
        children: <EditGenreModalContent libraryId={libraryId} trackIds={trackIds} />,
        size: 'md',
        title,
    });
}

function EditGenreModalContent({ libraryId, trackIds }: EditGenreModalProps) {
    const { t } = useTranslation();
    const formatGenre = useGenreLabel();
    const queryClient = useQueryClient();

    const initial = useMemo(() => {
        if (trackIds.length === 1) {
            return getTrackClassification(libraryId, trackIds[0]);
        }
        return undefined;
    }, [libraryId, trackIds]);

    const [primary, setPrimary] = useState<null | string>(initial?.primaryGenre ?? null);
    const [saving, setSaving] = useState(false);

    const options = useMemo(() => {
        const parents = getParentGenres();
        return parents.map((parent) => {
            const subs = getSubGenres(parent.id);
            return {
                group: formatGenre(parent.id),
                items: [
                    { label: formatGenre(parent.id), value: parent.id },
                    ...subs.map((sub) => ({ label: formatGenre(sub.id), value: sub.id })),
                ],
            };
        });
    }, [formatGenre]);

    const invalidateGenres = () => {
        void queryClient.invalidateQueries({ queryKey: ['recommendation', 'genres', libraryId] });
        void queryClient.invalidateQueries({ queryKey: queryKeys.genres.list(libraryId) });
        void queryClient.invalidateQueries({ queryKey: queryKeys.genres.count(libraryId) });
    };

    const handleSave = async () => {
        if (!primary) return;
        const bridge = getDesktopBridge()?.hostBridge?.recommendation;
        if (!bridge?.setTrackGenres) return;
        setSaving(true);
        try {
            await bridge.setTrackGenres({
                libraryId,
                primaryGenre: primary,
                trackIds,
            });
            setManualClassificationsOptimistic(libraryId, trackIds, primary);
            invalidateGenres();
            closeAllModals();
        } catch (error) {
            toast.error({
                message: error instanceof Error ? error.message : t('error.genericError'),
            });
        } finally {
            setSaving(false);
        }
    };

    const handleResetToAuto = async () => {
        const bridge = getDesktopBridge()?.hostBridge?.recommendation;
        if (!bridge?.clearTrackGenres) return;
        setSaving(true);
        try {
            await bridge.clearTrackGenres({ libraryId, trackIds });
            removeClassificationsOptimistic(libraryId, trackIds);
            invalidateGenres();
            closeAllModals();
        } catch (error) {
            toast.error({
                message: error instanceof Error ? error.message : t('error.genericError'),
            });
        } finally {
            setSaving(false);
        }
    };

    return (
        <Stack gap="md">
            {initial?.isLocked && (
                <Badge
                    leftSection={<Icon icon="lock" size="xs" />}
                    size="sm"
                    variant="light"
                    w="fit-content"
                >
                    {t('genreUi.lockedBadge')}
                </Badge>
            )}
            <Select
                data={options}
                label={t('genreUi.primaryLabel')}
                onChange={setPrimary}
                searchable
                value={primary}
            />
            <Group justify="space-between" mt="sm">
                <Button disabled={saving} onClick={() => void handleResetToAuto()} variant="subtle">
                    {t('action.resetGenresToAuto')}
                </Button>
                <Group gap="xs">
                    <Button disabled={saving} onClick={() => closeAllModals()} variant="default">
                        {t('common.cancel')}
                    </Button>
                    <Button
                        disabled={saving || !primary}
                        onClick={() => void handleSave()}
                        variant="filled"
                    >
                        {t('common.save')}
                    </Button>
                </Group>
            </Group>
        </Stack>
    );
}
