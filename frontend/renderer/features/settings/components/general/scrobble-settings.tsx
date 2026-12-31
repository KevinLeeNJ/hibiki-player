import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { LinkageNotice } from '/@/renderer/features/settings/components/primitives/linkage-notice';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { getServerSettingsCapabilities } from '/@/renderer/features/shared/utils/source-capabilities';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { useAppStore, useAppStoreActions, useCurrentServer } from '/@/renderer/store';
import {
    ScrobbleMinimumMode,
    usePlaybackSettings,
    useSettingsStore,
    useSettingsStoreActions,
} from '/@/renderer/store/settings.store';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { Select } from '/@/shared/components/select/select';
import { Slider } from '/@/shared/components/slider/slider';
import { Switch } from '/@/shared/components/switch/switch';

export const ScrobbleSettings = memo(() => {
    const { t } = useTranslation();
    const server = useCurrentServer();
    const { showScrobble } = getServerSettingsCapabilities(server);
    const hasStreamingBridge = Boolean(getDesktopBridge()?.hostBridge?.streaming);
    const settings = usePlaybackSettings();
    const { setSettings } = useSettingsStoreActions();

    const scrobbleMinimumMode = useSettingsStore((state) => state.playback.scrobble.minimumMode);
    const libraryScrobbleEnabled = settings.scrobble.enabled;
    const streamingScrobbleEnabled =
        settings.scrobble.streamingEnabled ?? settings.scrobble.enabled;
    const anyScrobbleEnabled =
        (showScrobble && libraryScrobbleEnabled) ||
        (hasStreamingBridge && streamingScrobbleEnabled);
    const privateMode = useAppStore((state) => state.privateMode);
    const { setPrivateMode } = useAppStoreActions();

    if (!showScrobble && !hasStreamingBridge) {
        return null;
    }

    const scrobbleOptions: SettingOption[] = [
        {
            control: (
                <Switch
                    aria-label="Toggle personal library scrobble"
                    defaultChecked={libraryScrobbleEnabled}
                    onChange={(e) => {
                        setSettings({
                            playback: {
                                scrobble: {
                                    enabled: e.currentTarget.checked,
                                },
                            },
                        });
                    }}
                />
            ),
            description: t('setting.scrobbleLibrary', {
                context: 'description',
            }),
            isHidden: !showScrobble,
            title: t('setting.scrobbleLibrary'),
        },
        {
            control: (
                <Switch
                    aria-label="Toggle streaming platform scrobble"
                    defaultChecked={streamingScrobbleEnabled}
                    onChange={(e) => {
                        setSettings({
                            playback: {
                                scrobble: {
                                    streamingEnabled: e.currentTarget.checked,
                                },
                            },
                        });
                    }}
                />
            ),
            description: t('setting.scrobbleStreaming', {
                context: 'description',
            }),
            isHidden: !hasStreamingBridge,
            title: t('setting.scrobbleStreaming'),
        },
        {
            control: (
                <Select
                    data={[
                        {
                            label: t('setting.scrobbleMinimumMode', {
                                context: 'optionBoth',
                            }),
                            value: ScrobbleMinimumMode.BOTH,
                        },
                        {
                            label: t('setting.scrobbleMinimumMode', {
                                context: 'optionSeconds',
                            }),
                            value: ScrobbleMinimumMode.SECONDS,
                        },
                        {
                            label: t('setting.scrobbleMinimumMode', {
                                context: 'optionPercentage',
                            }),
                            value: ScrobbleMinimumMode.PERCENTAGE,
                        },
                    ]}
                    defaultValue={settings.scrobble.minimumMode}
                    onChange={(e) =>
                        setSettings({
                            playback: {
                                scrobble: {
                                    minimumMode: e as ScrobbleMinimumMode,
                                },
                            },
                        })
                    }
                />
            ),
            description: t('setting.scrobbleMinimumMode', {
                context: 'description',
            }),
            isHidden: !anyScrobbleEnabled,
            title: t('setting.scrobbleMinimumMode'),
        },
        {
            control: (
                <Slider
                    aria-label="Scrobble percentage"
                    defaultValue={settings.scrobble.scrobbleAtPercentage}
                    label={`${settings.scrobble.scrobbleAtPercentage}%`}
                    max={90}
                    min={25}
                    onChange={(e) => {
                        setSettings({
                            playback: {
                                scrobble: {
                                    scrobbleAtPercentage: e,
                                },
                            },
                        });
                    }}
                />
            ),
            description: t('setting.minimumScrobblePercentage', {
                context: 'description',
            }),
            isHidden: !anyScrobbleEnabled || scrobbleMinimumMode === ScrobbleMinimumMode.SECONDS,
            title: t('setting.minimumScrobblePercentage'),
        },
        {
            control: (
                <NumberInput
                    aria-label="Scrobble duration in seconds"
                    defaultValue={settings.scrobble.scrobbleAtDuration}
                    max={1200}
                    min={0}
                    onChange={(e) => {
                        if (e === '') return;
                        setSettings({
                            playback: {
                                scrobble: {
                                    scrobbleAtDuration: Number(e),
                                },
                            },
                        });
                    }}
                />
            ),
            description: t('setting.minimumScrobbleSeconds', {
                context: 'description',
            }),
            isHidden: !anyScrobbleEnabled || scrobbleMinimumMode === ScrobbleMinimumMode.PERCENTAGE,
            title: t('setting.minimumScrobbleSeconds'),
        },
    ];

    return (
        <SettingsSection
            extra={
                privateMode ? (
                    <LinkageNotice
                        actionLabel={t('linkage.disablePrivateMode')}
                        message={t('linkage.scrobblePausedPrivateMode')}
                        onAction={() => setPrivateMode(false)}
                    />
                ) : undefined
            }
            options={scrobbleOptions}
            sectionId="online-scrobble"
            title={t('page.setting.scrobble')}
        />
    );
});
