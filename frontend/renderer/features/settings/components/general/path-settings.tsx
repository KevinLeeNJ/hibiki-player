import { useQuery } from '@tanstack/react-query';
import { memo, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { SettingsSection } from '/@/renderer/features/settings/components/settings-section';
import { getServerSettingsCapabilities } from '/@/renderer/features/shared/utils/source-capabilities';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import {
    useCurrentServer,
    useCurrentServerId,
    useGeneralSettings,
    useSettingsStoreActions,
} from '/@/renderer/store';
import { useResolvedSongPath } from '/@/renderer/utils/resolve-song-path';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Code } from '/@/shared/components/code/code';
import { Group } from '/@/shared/components/group/group';
import { Stack } from '/@/shared/components/stack/stack';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Text } from '/@/shared/components/text/text';
import { useDebouncedCallback } from '/@/shared/hooks/use-debounced-callback';
import { Played } from '/@/shared/types/domain-types';

interface PathSettingsProps {
    persistImmediately?: boolean;
    previewPath?: null | string;
}

export const PathSettings = memo(
    ({ persistImmediately = false, previewPath }: PathSettingsProps) => {
        const { t } = useTranslation();
        const server = useCurrentServer();
        const serverId = useCurrentServerId();
        const { showPathReplace } = getServerSettingsCapabilities(server);
        const randomSong = useQuery({
            ...songsQueries.random({
                query: { limit: 1, played: Played.All },
                serverId,
            }),
            enabled: previewPath === undefined && showPathReplace,
            gcTime: Infinity,
            staleTime: Infinity,
        });

        const { pathReplace, pathReplaceWith } = useGeneralSettings();
        const { setSettings } = useSettingsStoreActions();
        const resolvedPreviewPath = useResolvedSongPath(
            previewPath === undefined ? randomSong.data?.items[0]?.path : previewPath,
        );

        const [localPathReplace, setLocalPathReplace] = useState(pathReplace);
        const [localPathReplaceWith, setLocalPathReplaceWith] = useState(pathReplaceWith);

        useEffect(() => {
            setLocalPathReplace(pathReplace);
        }, [pathReplace]);

        useEffect(() => {
            setLocalPathReplaceWith(pathReplaceWith);
        }, [pathReplaceWith]);

        const debouncedSetPathReplace = useDebouncedCallback((value: string) => {
            setSettings({
                general: {
                    pathReplace: value,
                },
            });
        }, 500);

        const debouncedSetPathReplaceWith = useDebouncedCallback((value: string) => {
            setSettings({
                general: {
                    pathReplaceWith: value,
                },
            });
        }, 500);

        const content = (
            <Stack gap="md">
                {previewPath !== undefined && <Text>{t('setting.pathReplace')}</Text>}
                <Code block>
                    <Text isMuted size="md">
                        {resolvedPreviewPath || ''}
                    </Text>
                </Code>
                <Group gap="md" grow>
                    <TextInput
                        onChange={(e) => {
                            const value = e.currentTarget.value;
                            setLocalPathReplace(value);
                            if (persistImmediately) {
                                setSettings({ general: { pathReplace: value } });
                            } else {
                                debouncedSetPathReplace(value);
                            }
                        }}
                        placeholder={t('setting.pathReplace_optionRemovePrefix')}
                        value={localPathReplace}
                    />
                    <TextInput
                        onChange={(e) => {
                            const value = e.currentTarget.value;
                            setLocalPathReplaceWith(value);
                            if (persistImmediately) {
                                setSettings({ general: { pathReplaceWith: value } });
                            } else {
                                debouncedSetPathReplaceWith(value);
                            }
                        }}
                        placeholder={t('setting.pathReplace_optionAddPrefix')}
                        value={localPathReplaceWith}
                    />
                </Group>
            </Stack>
        );

        if (previewPath !== undefined) {
            return content;
        }

        if (!showPathReplace) {
            return null;
        }

        return (
            <SettingsSection
                extra={content}
                options={[]}
                showExtraWhenEmpty
                title={
                    <Group gap="xs">
                        <span>{t('setting.pathReplace')}</span>
                        <ActionIcon
                            icon="refresh"
                            loading={randomSong.isFetching}
                            onClick={() => randomSong.refetch()}
                            size="xs"
                            variant="subtle"
                        />
                    </Group>
                }
            />
        );
    },
);
