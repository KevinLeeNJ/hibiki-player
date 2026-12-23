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
import { useVisualizerExclusiveBlocked } from '/@/renderer/features/player/hooks/use-visualizer-exclusive-blocked';
import {
    getDefaultAudioDevice,
    selectAudioDestination,
    useAudioDevices,
} from '/@/renderer/features/settings/components/playback/audio-settings';
import { SettingRow } from '/@/renderer/features/settings/components/primitives/setting-row';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import {
    usePlaybackType,
    usePlayerActions,
    usePlayerProperties,
    usePlayerSpeed,
    usePlayerStatus,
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
import { Group } from '/@/shared/components/group/group';
import { Popover } from '/@/shared/components/popover/popover';
import { Select } from '/@/shared/components/select/select';
import { Switch } from '/@/shared/components/switch/switch';
import { Text } from '/@/shared/components/text/text';
import { PlayerStatus, PlayerStyle, PlayerType } from '/@/shared/types/types';

const ipc = isDesktop() ? (getDesktopBridge()?.ipc ?? null) : null;

export const PlayerConfig = () => {
    const { t } = useTranslation();
    const preservePitch = useSettingsStore((state) => state.playback.preservePitch);
    const showLyricsInSidebar = useShowLyricsInSidebar();
    const showQueueInSidebar = useShowQueueInSidebar();
    const showVisualizerInSidebar = useShowVisualizerInSidebar();
    const combinedLyricsAndVisualizer = useCombinedLyricsAndVisualizer();
    const visualizerBlocked = useVisualizerExclusiveBlocked();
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
                        {!isDesktop() && (
                            <SettingRow
                                compact
                                control={<AudioPlayerTypeConfig />}
                                title={t('setting.audioPlayer')}
                            />
                        )}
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
                        <SettingRow
                            compact
                            control={
                                <Switch
                                    aria-label={t('setting.showQueueInSidebar')}
                                    checked={showQueueInSidebar}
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
                                    disabled={visualizerBlocked}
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
                                visualizerBlocked ? t('visualizer.exclusiveUnavailable') : undefined
                            }
                            title={t('setting.showVisualizerInSidebar')}
                        />
                        <SettingRow
                            compact
                            control={
                                <Switch
                                    aria-label={t('setting.combinedLyricsAndVisualizer')}
                                    checked={combinedLyricsAndVisualizer}
                                    disabled={visualizerBlocked}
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
                                visualizerBlocked ? t('visualizer.exclusiveUnavailable') : undefined
                            }
                            title={t('setting.combinedLyricsAndVisualizer')}
                        />
                    </section>
                </div>
            </Popover.Dropdown>
        </Popover>
    );
};

const AudioPlayerTypeConfig = () => {
    const status = usePlayerStatus();
    const playbackSettings = usePlaybackSettings();
    const { setSettings } = useSettingsStoreActions();

    const isCasting = playbackSettings.type === PlayerType.DLNA;

    return (
        <Group gap="xs" wrap="nowrap">
            <Select
                comboboxProps={{ withinPortal: false }}
                data={[
                    { label: 'Web', value: PlayerType.WEB },
                    { label: 'Jukebox', value: PlayerType.JUKEBOX },
                    ...(isCasting
                        ? [{ disabled: true, label: 'DLNA', value: PlayerType.DLNA }]
                        : []),
                ]}
                defaultValue={playbackSettings.type}
                disabled={status === PlayerStatus.PLAYING || isCasting}
                onChange={(e) => {
                    setSettings({
                        playback: { ...playbackSettings, type: e as PlayerType },
                    });
                    ipc?.send('settings-set', {
                        property: 'playbackType',
                        value: e,
                    });
                }}
            />
        </Group>
    );
};

const AudioDeviceConfig = () => {
    const status = usePlayerStatus();
    const playbackType = usePlaybackType();
    const playbackSettings = usePlaybackSettings();

    const audioDevices = useAudioDevices(playbackType);
    const audioDeviceId =
        playbackType === PlayerType.JUKEBOX
            ? PlayerType.JUKEBOX
            : playbackSettings.nativeAudioDeviceId;

    return (
        <Select
            comboboxProps={{ withinPortal: false }}
            data={audioDevices}
            disabled={status === PlayerStatus.PLAYING}
            key={playbackType}
            onChange={selectAudioDestination}
            value={audioDeviceId ?? getDefaultAudioDevice(audioDevices)}
        />
    );
};
