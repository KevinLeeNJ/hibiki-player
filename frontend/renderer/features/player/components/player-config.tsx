import clsx from 'clsx';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { PitchControls, PlaybackSpeedSlider } from './playback-speed-controls';
import styles from './player-config.module.css';

import {
    CrossfadeDurationConfig,
    CrossfadeStyleConfig,
    TransitionTypeConfig,
} from '/@/renderer/features/player/components/transition-config';
import { useVisualizerBlockReason } from '/@/renderer/features/player/hooks/use-visualizer-exclusive-blocked';
import {
    getDefaultAudioDevice,
    selectAudioDestination,
    useAudioDevices,
} from '/@/renderer/features/settings/components/playback/audio-settings';
import {
    LinkageNotice,
    stopDlnaCast,
} from '/@/renderer/features/settings/components/primitives/linkage-notice';
import { SettingRow } from '/@/renderer/features/settings/components/primitives/setting-row';
import {
    usePlaybackType,
    usePlayerActions,
    usePlayerProperties,
    usePlayerSpeed,
    usePlayerStatus,
    useSideQueueType,
} from '/@/renderer/store';
import {
    useCombinedLyricsAndVisualizer,
    usePlaybackSettings,
    useSettingsStore,
    useSettingsStoreActions,
    useShowLyricsInSidebar,
    useShowQueueInSidebar,
    useShowVisualizerInSidebar,
} from '/@/renderer/store/settings.store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Popover } from '/@/shared/components/popover/popover';
import { Select } from '/@/shared/components/select/select';
import { Switch } from '/@/shared/components/switch/switch';
import { Text } from '/@/shared/components/text/text';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { PlayerStatus, PlayerStyle } from '/@/shared/types/types';

export const PlayerConfig = () => {
    const { t } = useTranslation();
    const preservePitch = useSettingsStore((state) => state.playback.preservePitch);
    const showLyricsInSidebar = useShowLyricsInSidebar();
    const showQueueInSidebar = useShowQueueInSidebar();
    const showVisualizerInSidebar = useShowVisualizerInSidebar();
    const combinedLyricsAndVisualizer = useCombinedLyricsAndVisualizer();
    const sideQueueType = useSideQueueType();
    const visualizerBlockReason = useVisualizerBlockReason();
    const visualizerBlocked = visualizerBlockReason !== null;
    const sidebarPanelsBlocked = sideQueueType !== 'sideQueue';
    const combineNeedsBoth =
        !sidebarPanelsBlocked &&
        !visualizerBlocked &&
        (!showLyricsInSidebar || !showVisualizerInSidebar);
    const visualizerReasonText =
        visualizerBlockReason === 'dlna'
            ? t('linkage.dlnaVisualizerUnavailable')
            : t('visualizer.exclusiveUnavailable');
    const { crossfadeDuration, transitionType } = usePlayerProperties();
    const speed = usePlayerSpeed();
    const { setSpeed } = usePlayerActions();

    const playbackSettings = usePlaybackSettings();
    const { setSettings } = useSettingsStoreActions();

    const setPreservePitch = useCallback(
        (value: boolean) => {
            setSettings({
                playback: { ...playbackSettings, preservePitch: value },
            });
        },
        [playbackSettings, setSettings],
    );

    const isSpeedModified = Math.abs(speed - 1) > 0.005;

    return (
        <Popover position="top" withArrow>
            <Popover.Target>
                <ActionIcon
                    data-tour="playerbar-config"
                    icon="mediaSettings"
                    iconProps={{
                        size: 'lg',
                    }}
                    size="sm"
                    stopsPropagation
                    tooltip={{
                        label: t('common.setting', { count: 2 }),
                        openDelay: 0,
                    }}
                    variant="subtle"
                />
            </Popover.Target>
            <Popover.Dropdown
                maw="calc(100vw - 32px)"
                onClick={(e) => e.stopPropagation()}
                p="md"
                w={456}
            >
                <div className={styles.dropdown}>
                    <section className={styles.section}>
                        <div className={styles.sectionLabel}>{t('player.quickSettings.audio')}</div>
                        <SettingRow
                            compact
                            control={<AudioDeviceConfig />}
                            title={t('setting.audioDevice')}
                        />
                    </section>

                    <section className={styles.section}>
                        <div className={styles.sectionLabel}>
                            {t('player.quickSettings.transition')}
                        </div>
                        <SettingRow
                            compact
                            control={<TransitionTypeConfig />}
                            title={t('setting.playbackStyle')}
                        />
                        {transitionType === PlayerStyle.CROSSFADE && (
                            <>
                                <SettingRow
                                    compact
                                    control={<CrossfadeStyleConfig />}
                                    title={t('setting.crossfadeStyle')}
                                />
                                <div className={styles.sliderBlock}>
                                    <div className={styles.sliderHeader}>
                                        <Text isNoSelect size="sm">
                                            {t('setting.crossfadeDuration')}
                                        </Text>
                                        <span className={styles.durationReadout}>
                                            {crossfadeDuration}s
                                        </span>
                                    </div>
                                    <div style={{ paddingBottom: 16 }}>
                                        <CrossfadeDurationConfig />
                                    </div>
                                </div>
                            </>
                        )}
                    </section>

                    <section className={styles.section}>
                        <div className={styles.sectionLabel}>{t('player.quickSettings.speed')}</div>
                        <div className={styles.sliderBlock}>
                            <div className={styles.sliderHeader}>
                                <Text isNoSelect size="sm">
                                    {t('player.playbackSpeed')}
                                </Text>
                                <button
                                    className={clsx(styles.speedReadout, {
                                        [styles.speedReadoutModified]: isSpeedModified,
                                    })}
                                    disabled={!isSpeedModified}
                                    onClick={() => setSpeed(1)}
                                    onDoubleClick={() => setSpeed(1)}
                                    title={isSpeedModified ? '1.00×' : undefined}
                                    type="button"
                                >
                                    {speed.toFixed(2)}×
                                </button>
                            </div>
                            <PlaybackSpeedSlider width="100%" />
                        </div>
                        <SettingRow
                            compact
                            control={
                                <Switch
                                    aria-label={t('setting.preservePitch')}
                                    checked={preservePitch}
                                    onChange={(e) => setPreservePitch(e.currentTarget.checked)}
                                />
                            }
                            title={t('setting.preservePitch')}
                        />
                        {!preservePitch && <PitchControls />}
                    </section>

                    <section className={styles.section}>
                        <div className={styles.sectionLabel}>
                            {t('player.quickSettings.sidebar')}
                        </div>
                        {sidebarPanelsBlocked && (
                            <LinkageNotice
                                actionLabel={t('linkage.switchToAttachedSidebar')}
                                message={t('linkage.sidebarRequiresAttached')}
                                onAction={() =>
                                    setSettings({ general: { sideQueueType: 'sideQueue' } })
                                }
                            />
                        )}
                        <SettingRow
                            compact
                            control={
                                <Switch
                                    aria-label={t('setting.showQueueInSidebar')}
                                    checked={showQueueInSidebar}
                                    disabled={sidebarPanelsBlocked}
                                    onChange={(e) =>
                                        setSettings({
                                            general: {
                                                showQueueInSidebar: e.currentTarget.checked,
                                            },
                                        })
                                    }
                                />
                            }
                            title={t('setting.showQueueInSidebar')}
                        />
                        <SettingRow
                            compact
                            control={
                                <Switch
                                    aria-label={t('setting.showLyricsInSidebar')}
                                    checked={showLyricsInSidebar}
                                    disabled={sidebarPanelsBlocked}
                                    onChange={(e) =>
                                        setSettings({
                                            general: {
                                                showLyricsInSidebar: e.currentTarget.checked,
                                            },
                                        })
                                    }
                                />
                            }
                            title={t('setting.showLyricsInSidebar')}
                        />
                        <SettingRow
                            compact
                            control={
                                <Switch
                                    aria-label={t('setting.showVisualizerInSidebar')}
                                    checked={showVisualizerInSidebar}
                                    disabled={sidebarPanelsBlocked || visualizerBlocked}
                                    onChange={(e) =>
                                        setSettings({
                                            general: {
                                                showVisualizerInSidebar: e.currentTarget.checked,
                                            },
                                        })
                                    }
                                />
                            }
                            description={
                                !sidebarPanelsBlocked && visualizerBlocked
                                    ? visualizerReasonText
                                    : undefined
                            }
                            title={t('setting.showVisualizerInSidebar')}
                        />
                        <SettingRow
                            compact
                            control={
                                <Switch
                                    aria-label={t('setting.combinedLyricsAndVisualizer')}
                                    checked={combinedLyricsAndVisualizer}
                                    disabled={
                                        sidebarPanelsBlocked ||
                                        visualizerBlocked ||
                                        combineNeedsBoth
                                    }
                                    onChange={(e) =>
                                        setSettings({
                                            general: {
                                                combinedLyricsAndVisualizer:
                                                    e.currentTarget.checked,
                                            },
                                        })
                                    }
                                />
                            }
                            description={
                                !sidebarPanelsBlocked && visualizerBlocked
                                    ? visualizerReasonText
                                    : combineNeedsBoth
                                      ? t('linkage.combineRequiresBoth')
                                      : undefined
                            }
                            title={t('setting.combinedLyricsAndVisualizer')}
                        />
                        {!sidebarPanelsBlocked && visualizerBlocked && (
                            <LinkageNotice
                                actionLabel={
                                    visualizerBlockReason === 'dlna'
                                        ? t('linkage.stopDlnaCast')
                                        : t('linkage.disableExclusiveMode')
                                }
                                message={visualizerReasonText}
                                onAction={() => {
                                    if (visualizerBlockReason === 'dlna') {
                                        void stopDlnaCast();
                                    } else {
                                        setSettings({
                                            playback: {
                                                mpvProperties: { audioExclusiveMode: 'no' },
                                            },
                                        });
                                    }
                                }}
                            />
                        )}
                    </section>
                </div>
            </Popover.Dropdown>
        </Popover>
    );
};

const AudioDeviceConfig = () => {
    const { t } = useTranslation();
    const status = usePlayerStatus();
    const playbackType = usePlaybackType();
    const playbackSettings = usePlaybackSettings();
    const isPlaying = status === PlayerStatus.PLAYING;

    const audioDevices = useAudioDevices(playbackType);
    const audioDeviceId = playbackSettings.nativeAudioDeviceId;

    return (
        <Tooltip disabled={!isPlaying} label={t('linkage.pauseToSwitchDevice')}>
            <div>
                <Select
                    comboboxProps={{ withinPortal: false }}
                    data={audioDevices}
                    disabled={isPlaying}
                    key={playbackType}
                    onChange={selectAudioDestination}
                    value={audioDeviceId ?? getDefaultAudioDevice(audioDevices)}
                />
            </div>
        </Tooltip>
    );
};
