import { t } from 'i18next';
import {
    type CSSProperties,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    WheelEvent,
} from 'react';
import { useTranslation } from 'react-i18next';

import { PopoverPlayQueue } from '/@/renderer/features/now-playing/components/popover-play-queue';
import { AnimatedControlSlot } from '/@/renderer/features/player/components/animated-control-slot';
import { DlnaCastButton } from '/@/renderer/features/player/components/dlna-cast-button';
import { DlnaVolumeButton } from '/@/renderer/features/player/components/dlna/volume-button';
import { PlayerConfig } from '/@/renderer/features/player/components/player-config';
import { CustomPlayerbarSlider } from '/@/renderer/features/player/components/playerbar-slider';
import { SleepTimerButton } from '/@/renderer/features/player/components/sleep-timer-button';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { usePlayerbarControlVisibility } from '/@/renderer/features/player/hooks/use-playerbar-control-visibility';
import { isOnlineSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import {
    selectAudioDestination,
    useAudioDevices,
} from '/@/renderer/features/settings/components/playback/audio-settings';
import { LinkageNotice } from '/@/renderer/features/settings/components/primitives/linkage-notice';
import { openSettingsModal } from '/@/renderer/features/settings/utils/open-settings-modal';
import {
    ListConfigBooleanControl,
    ListConfigTable,
} from '/@/renderer/features/shared/components/list-config-menu';
import { useSetRating } from '/@/renderer/features/shared/hooks/use-set-rating';
import { useCreateFavorite } from '/@/renderer/features/shared/mutations/create-favorite-mutation';
import { useDeleteFavorite } from '/@/renderer/features/shared/mutations/delete-favorite-mutation';
import {
    canFavoriteItem,
    canRateItem,
} from '/@/renderer/features/shared/utils/source-capabilities';
import { useHotkeys } from '/@/renderer/hooks/use-hotkeys';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import {
    AUTO_DJ_MODE,
    AUTO_DJ_STRATEGY,
    type AutoDJStrategy,
    useAppStoreActions,
    useAutoDJSettings,
    useCurrentServer,
    useFullScreenPlayerStore,
    useHotkeySettings,
    useLocalRecommendationSettings,
    usePlaybackSettings,
    usePlaybackType,
    usePlayerActions,
    usePlayerData,
    usePlayerMuted,
    usePlayerProperties,
    usePlayerSong,
    usePlayerVolume,
    useSetFullScreenPlayerStore,
    useSettingsStoreActions,
    useShowFavorites,
    useShowRatings,
    useSidebarRightExpanded,
    useSideQueueType,
    useVolumeWheelStep,
    useVolumeWidth,
} from '/@/renderer/store';
import { useFullScreenPlayerStoreActions } from '/@/renderer/store/full-screen-player.store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { Flex } from '/@/shared/components/flex/flex';
import { Group } from '/@/shared/components/group/group';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { Paper } from '/@/shared/components/paper/paper';
import { Popover } from '/@/shared/components/popover/popover';
import { Rating } from '/@/shared/components/rating/rating';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Select } from '/@/shared/components/select/select';
import { Slider } from '/@/shared/components/slider/slider';
import { Stack } from '/@/shared/components/stack/stack';
import { useMediaQuery } from '/@/shared/hooks/use-media-query';
import { useThrottledCallback } from '/@/shared/hooks/use-throttled-callback';
import { useThrottledValue } from '/@/shared/hooks/use-throttled-value';
import { LibraryItem, QueueSong } from '/@/shared/types/domain-types';
import { PlayerRepeat, PlayerType } from '/@/shared/types/types';

export const RightControls = () => {
    const server = useCurrentServer();
    const currentSong = usePlayerSong();
    const showRatings = useShowRatings();
    const showFavorites = useShowFavorites();
    const playbackType = usePlaybackType();
    const { showLyricsButton, showQueueButton } = usePlayerbarControlVisibility();
    const isCompactControls = useMediaQuery('(max-width: 1120px)');
    const controlsGap = isCompactControls ? 4 : 10;
    const canFavorite = showFavorites && canFavoriteItem({ item: currentSong, server });
    const canRate = showRatings && canRateItem({ item: currentSong, server });

    return (
        <Flex
            align="flex-end"
            direction="column"
            h="100%"
            px={isCompactControls ? '0.5rem' : '1rem'}
            py="0.5rem"
            style={{ '--right-controls-gap': `${controlsGap}px` } as CSSProperties}
        >
            <Group h="calc(100% / 3)">
                {canRate && <RatingButton />}
                <AutoDJButton />
            </Group>
            <Group align="center" gap={controlsGap} wrap="nowrap">
                <DlnaCastButton />
                <SleepTimerButton />
                <PlayerConfig />
                <AnimatedControlSlot
                    gap={controlsGap}
                    isVisible={showLyricsButton}
                    slotKey="lyrics-button"
                >
                    <LyricsButton />
                </AnimatedControlSlot>
                <AnimatedControlSlot
                    gap={controlsGap}
                    isVisible={canFavorite}
                    slotKey="favorite-button"
                >
                    <FavoriteButton />
                </AnimatedControlSlot>
                <AnimatedControlSlot
                    gap={controlsGap}
                    isVisible={showQueueButton}
                    slotKey="queue-button"
                >
                    <QueueButton />
                </AnimatedControlSlot>
                {playbackType === PlayerType.DLNA ? <DlnaVolumeButton /> : <VolumeButton />}
            </Group>
            <Group h="calc(100% / 3)" />
        </Flex>
    );
};

const AutoDJButton = () => {
    const { t } = useTranslation();
    const settings = useAutoDJSettings();
    const { enabled: localRecEnabled } = useLocalRecommendationSettings();
    const currentSong = usePlayerSong();
    const { repeat } = usePlayerProperties();
    const { setRepeat } = usePlayerActions();
    const { setSettings } = useSettingsStoreActions();

    const currentIsOnline = Boolean(currentSong?.id && isOnlineSong(currentSong));
    const isAutoDjDisabled = !settings.enabled;
    const isRepeatOne = repeat === PlayerRepeat.ONE;

    const strategySelectData = useMemo(
        () => [
            {
                label: t('setting.autoDJ_strategy_option_similar'),
                value: AUTO_DJ_STRATEGY.SIMILAR,
            },
            {
                label: t('setting.autoDJ_strategy_option_library_random'),
                value: AUTO_DJ_STRATEGY.LIBRARY_RANDOM,
            },
        ],
        [t],
    );

    const strategyTitle =
        settings.mode === AUTO_DJ_MODE.ALBUMS
            ? t('setting.autoDJ_albumStrategy')
            : t('setting.autoDJ_songStrategy');

    const strategyValue =
        settings.mode === AUTO_DJ_MODE.ALBUMS
            ? (settings.albumStrategy ?? AUTO_DJ_STRATEGY.SIMILAR)
            : (settings.songStrategy ?? AUTO_DJ_STRATEGY.SIMILAR);
    const isLibraryRandom = strategyValue === AUTO_DJ_STRATEGY.LIBRARY_RANDOM;
    const onlySimilarDisabled = isAutoDjDisabled || currentIsOnline || isLibraryRandom;
    const strategyDisabled = isAutoDjDisabled || currentIsOnline;
    const needsAudioAnalysis =
        settings.enabled &&
        !currentIsOnline &&
        strategyValue === AUTO_DJ_STRATEGY.SIMILAR &&
        !localRecEnabled;

    const enabledOptions = useMemo(
        () => [
            {
                component: (
                    <ListConfigBooleanControl
                        onChange={(value) => {
                            setSettings({
                                autoDJ: { enabled: value },
                            });
                        }}
                        value={settings.enabled}
                    />
                ),
                id: 'enabled',
                label: t('setting.autoDJ_enabled'),
            },
        ],
        [setSettings, settings.enabled, t],
    );

    const configOptions = useMemo(
        () => [
            {
                component: (
                    <Select
                        comboboxProps={{ withinPortal: false }}
                        data={strategySelectData}
                        disabled={strategyDisabled}
                        onChange={(value) => {
                            if (!value) return;
                            setSettings({
                                autoDJ:
                                    settings.mode === AUTO_DJ_MODE.ALBUMS
                                        ? { albumStrategy: value as AutoDJStrategy }
                                        : { songStrategy: value as AutoDJStrategy },
                            });
                        }}
                        size="sm"
                        value={strategyValue}
                        variant="filled"
                        w="160px"
                    />
                ),
                description: currentIsOnline ? t('linkage.autoDjOnlineStrategyFixed') : undefined,
                id: 'strategy',
                label: strategyTitle,
            },
            {
                component: (
                    <NumberInput
                        aria-label={t('setting.autoDJ_itemCount')}
                        disabled={isAutoDjDisabled}
                        hideControls={false}
                        max={50}
                        min={1}
                        onChange={(e) => {
                            const n = Number(e);
                            if (Number.isFinite(n) && n >= 1) {
                                setSettings({
                                    autoDJ: {
                                        itemCount: Math.min(50, Math.round(n)),
                                    },
                                });
                            }
                        }}
                        size="sm"
                        value={Number(settings.itemCount)}
                        variant="filled"
                        w="96px"
                    />
                ),
                description: t('setting.autoDJ_itemCount_description'),
                id: 'itemCount',
                label: t('setting.autoDJ_itemCount'),
            },
            {
                component: (
                    <Slider
                        aria-label={t('setting.autoDJ_timing')}
                        disabled={isAutoDjDisabled}
                        marks={[
                            { label: '1', value: 1 },
                            { label: '2', value: 2 },
                            { label: '3', value: 3 },
                            { label: '4', value: 4 },
                            { label: '5', value: 5 },
                        ]}
                        max={5}
                        min={1}
                        onChange={(e) => {
                            const n = Number(e);
                            if (Number.isFinite(n) && n >= 1) {
                                setSettings({
                                    autoDJ: {
                                        timing: Math.min(5, Math.round(n)),
                                    },
                                });
                            }
                        }}
                        size="sm"
                        value={Number(settings.timing)}
                        variant="filled"
                        w="144px"
                    />
                ),
                description: t('setting.autoDJ_timing_description'),
                id: 'timing',
                label: t('setting.autoDJ_timing'),
            },
        ],
        [
            currentIsOnline,
            isAutoDjDisabled,
            setSettings,
            settings.itemCount,
            settings.mode,
            settings.timing,
            strategyDisabled,
            strategySelectData,
            strategyTitle,
            strategyValue,
            t,
        ],
    );

    const toggleOptions = useMemo(
        () => [
            {
                component: (
                    <ListConfigBooleanControl
                        disabled={isAutoDjDisabled}
                        onChange={(value) => {
                            setSettings({
                                autoDJ: {
                                    allowDuplicates: value,
                                },
                            });
                        }}
                        value={settings.allowDuplicates}
                    />
                ),
                description: t('setting.autoDJ_allowDuplicates_description'),
                id: 'allowDuplicates',
                label: t('setting.autoDJ_allowDuplicates'),
            },
            {
                component: (
                    <ListConfigBooleanControl
                        disabled={onlySimilarDisabled}
                        onChange={(value) => {
                            setSettings({
                                autoDJ: {
                                    onlySimilar: value,
                                },
                            });
                        }}
                        value={settings.onlySimilar}
                    />
                ),
                description: currentIsOnline
                    ? t('linkage.autoDjOnlineStrategyFixed')
                    : isLibraryRandom
                      ? t('linkage.autoDjOnlySimilarNeedsSimilar')
                      : t('setting.autoDJ_onlySimilar_description'),
                id: 'onlySimilar',
                label: t('setting.autoDJ_onlySimilar'),
            },
        ],
        [
            currentIsOnline,
            isAutoDjDisabled,
            isLibraryRandom,
            onlySimilarDisabled,
            setSettings,
            settings.allowDuplicates,
            settings.onlySimilar,
            t,
        ],
    );

    return (
        <Popover position="top-end" withArrow>
            <Popover.Target>
                <Button
                    onClick={(e) => {
                        e.stopPropagation();
                    }}
                    size="compact-xs"
                    style={{ color: settings.enabled ? 'var(--theme-colors-primary)' : undefined }}
                    uppercase
                    variant="transparent"
                >
                    {t('setting.autoDJ')}
                </Button>
            </Popover.Target>
            <Popover.Dropdown maw={480} miw={320} onClick={(e) => e.stopPropagation()} p="sm">
                <Stack gap="sm">
                    <Paper p="md" radius="md">
                        <ListConfigTable options={enabledOptions} />
                    </Paper>
                    {isAutoDjDisabled && <LinkageNotice message={t('linkage.autoDjEnableFirst')} />}
                    {settings.enabled &&
                        currentIsOnline &&
                        settings.mode === AUTO_DJ_MODE.ALBUMS && (
                            <LinkageNotice
                                actionLabel={t('linkage.switchToSongs')}
                                message={t('linkage.autoDjOnlineAlbumsUnavailable')}
                                onAction={() =>
                                    setSettings({ autoDJ: { mode: AUTO_DJ_MODE.SONGS } })
                                }
                            />
                        )}
                    {settings.enabled && isRepeatOne && (
                        <LinkageNotice
                            actionLabel={t('linkage.turnOffRepeatOne')}
                            message={t('linkage.autoDjRepeatOneActive')}
                            onAction={() => setRepeat(PlayerRepeat.NONE)}
                        />
                    )}
                    {needsAudioAnalysis && (
                        <LinkageNotice
                            actionLabel={t('linkage.openAudioAnalysis')}
                            message={t('linkage.autoDjNeedsAudioAnalysis')}
                            onAction={() =>
                                openSettingsModal({
                                    sectionId: 'playback-local-rec',
                                    tab: 'playback',
                                })
                            }
                        />
                    )}
                    <SegmentedControl
                        data={[
                            { label: t('setting.autoDJ_mode_songs'), value: AUTO_DJ_MODE.SONGS },
                            {
                                disabled: currentIsOnline,
                                label: t('setting.autoDJ_mode_albums'),
                                value: AUTO_DJ_MODE.ALBUMS,
                            },
                        ]}
                        disabled={isAutoDjDisabled}
                        onChange={(value) =>
                            setSettings({
                                autoDJ: {
                                    mode: value as 'albums' | 'songs',
                                },
                            })
                        }
                        value={settings.mode}
                        w="100%"
                    />
                    <Paper p="md" radius="md">
                        <ListConfigTable options={configOptions} />
                    </Paper>
                    <Paper p="md" radius="md">
                        <ListConfigTable options={toggleOptions} />
                    </Paper>
                </Stack>
            </Popover.Dropdown>
        </Popover>
    );
};

const QueueButton = () => {
    const { t } = useTranslation();
    const isSidebarRightExpanded = useSidebarRightExpanded();
    const { setSideBar } = useAppStoreActions();
    const sideQueueType = useSideQueueType();
    const { bindings } = useHotkeySettings();
    const [popoverOpened, setPopoverOpened] = useState(false);
    const handleToggleQueue = () => {
        if (sideQueueType === 'sideQueue') setSideBar({ rightExpanded: !isSidebarRightExpanded });
        else setPopoverOpened((prev) => !prev);
    };
    useHotkeys([
        [bindings.toggleQueue.isGlobal ? '' : bindings.toggleQueue.hotkey, handleToggleQueue],
    ]);
    if (sideQueueType === 'sideQueue') {
        return (
            <ActionIcon
                icon={isSidebarRightExpanded ? 'panelRightClose' : 'panelRightOpen'}
                iconProps={{ size: 'lg' }}
                onClick={(e) => {
                    e.stopPropagation();
                    handleToggleQueue();
                }}
                size="sm"
                tooltip={{
                    label: t('player.viewQueue'),
                    openDelay: 0,
                }}
                variant="subtle"
            />
        );
    }
    return (
        <PopoverPlayQueue
            onClose={() => setPopoverOpened(false)}
            onToggle={(e) => {
                e.stopPropagation();
                handleToggleQueue();
            }}
            opened={popoverOpened}
        />
    );
};

const LyricsButton = () => {
    const setFullScreenPlayerStore = useSetFullScreenPlayerStore();
    const activeTab = useFullScreenPlayerStore((state) => state.activeTab);
    const { setStore } = useFullScreenPlayerStoreActions();
    const isFullScreenPlayerExpanded = useFullScreenPlayerStore((state) => state.expanded);

    return (
        <ActionIcon
            data-tour="playerbar-lyrics"
            icon="microphone"
            iconProps={{
                color: activeTab === 'lyrics' && isFullScreenPlayerExpanded ? 'primary' : undefined,
                size: 'lg',
            }}
            onClick={(e) => {
                e.stopPropagation();
                if (!isFullScreenPlayerExpanded) {
                    setFullScreenPlayerStore({
                        activeTab: 'lyrics',
                        expanded: true,
                        visualizerExpanded: false,
                        visualizerReturnToPlayer: false,
                    });
                } else {
                    setStore({ activeTab: activeTab === 'lyrics' ? '' : 'lyrics' });
                }
            }}
            role="button"
            size="sm"
            tooltip={{
                label: t('player.lyrics'),
                openDelay: 0,
            }}
            variant="subtle"
        />
    );
};

const FavoriteButton = () => {
    const server = useCurrentServer();
    const currentSong = usePlayerSong();
    const { bindings } = useHotkeySettings();
    const addToFavoritesMutation = useCreateFavorite({});
    const removeFromFavoritesMutation = useDeleteFavorite({});

    const { previousSong } = usePlayerData();
    const change = (song: QueueSong | undefined, favorite = !song?.userFavorite) => {
        if (!song?.id || !canFavoriteItem({ item: song, server })) return;
        const mutation = favorite ? addToFavoritesMutation : removeFromFavoritesMutation;
        mutation.mutate({
            apiClientProps: { serverId: song._serverId || '' },
            query: { id: [song.id], type: LibraryItem.SONG },
        });
    };
    const commands = {
        favoriteCurrentAdd: () => change(currentSong, true),
        favoriteCurrentRemove: () => change(currentSong, false),
        favoriteCurrentToggle: () => change(currentSong),
        favoritePreviousAdd: () => change(previousSong, true),
        favoritePreviousRemove: () => change(previousSong, false),
        favoritePreviousToggle: () => change(previousSong),
    };
    type Command = keyof typeof commands;
    const latest = useRef(commands);
    latest.current = commands;
    useEffect(() => {
        if (!isDesktop()) return;
        return getDesktopBridge()?.utils?.rendererHotkeyAction((action) => {
            if (Object.hasOwn(latest.current, action)) latest.current[action as Command]();
        });
    }, []);
    useHotkeys(
        (Object.keys(commands) as Command[]).map((key) => [
            bindings[key].isGlobal ? '' : bindings[key].hotkey,
            commands[key],
        ]),
    );
    return (
        <ActionIcon
            icon="favorite"
            iconProps={{ fill: currentSong?.userFavorite ? 'primary' : undefined, size: 'lg' }}
            onClick={(e) => {
                e.stopPropagation();
                commands.favoriteCurrentToggle();
            }}
            size="sm"
            tooltip={{
                label: currentSong?.userFavorite ? t('player.unfavorite') : t('player.favorite'),
                openDelay: 0,
            }}
            variant="subtle"
        />
    );
};

const RatingButton = () => {
    const server = useCurrentServer();
    const currentSong = usePlayerSong();
    const setRating = useSetRating();
    const { bindings } = useHotkeySettings();
    const isSongDefined = Boolean(currentSong?.id);
    const showRating = isSongDefined && canRateItem({ item: currentSong, server });
    const handleUpdateRating = (rating: number) => {
        if (!currentSong || !canRateItem({ item: currentSong, server })) return;
        setRating(currentSong._serverId, [currentSong.id], LibraryItem.SONG, rating);
    };
    const ratingRef = useRef(handleUpdateRating);
    ratingRef.current = handleUpdateRating;

    useEffect(() => {
        if (!isDesktop()) return;
        return getDesktopBridge()?.utils?.rendererHotkeyAction((action) => {
            if (action.startsWith('rate')) {
                const rating = Number(action.slice(4));
                if (Number.isInteger(rating) && rating >= 0 && rating <= 5) {
                    ratingRef.current(rating);
                }
            }
        });
    }, []);

    useHotkeys([
        [bindings.rate0.isGlobal ? '' : bindings.rate0.hotkey, () => handleUpdateRating(0)],
        [bindings.rate1.isGlobal ? '' : bindings.rate1.hotkey, () => handleUpdateRating(1)],
        [bindings.rate2.isGlobal ? '' : bindings.rate2.hotkey, () => handleUpdateRating(2)],
        [bindings.rate3.isGlobal ? '' : bindings.rate3.hotkey, () => handleUpdateRating(3)],
        [bindings.rate4.isGlobal ? '' : bindings.rate4.hotkey, () => handleUpdateRating(4)],
        [bindings.rate5.isGlobal ? '' : bindings.rate5.hotkey, () => handleUpdateRating(5)],
    ]);
    return (
        <>
            {showRating && (
                <Rating
                    onChange={handleUpdateRating}
                    size="xs"
                    value={currentSong?.userRating || 0}
                />
            )}
        </>
    );
};

const VolumeButton = () => {
    const { bindings } = useHotkeySettings();
    const volume = usePlayerVolume();
    const muted = usePlayerMuted();
    const volumeWheelStep = useVolumeWheelStep();
    const volumeWidth = useVolumeWidth();
    const { decreaseVolume, increaseVolume, mediaToggleMute, setVolume } = usePlayer();
    const hideInlineSlider = useMediaQuery('(max-width: 980px)');
    const isCompactSlider = useMediaQuery('(max-width: 1180px)');
    const effectiveVolumeWidth = isCompactSlider ? Math.min(volumeWidth, 64) : volumeWidth;

    const playbackType = usePlaybackType();
    const playbackSettings = usePlaybackSettings();
    const audioDevices = useAudioDevices(playbackType);

    const currentAudioDeviceId = playbackSettings.nativeAudioDeviceId ?? 'default';

    const handleSelectAudioDevice = useCallback((deviceId: null | string) => {
        selectAudioDestination(deviceId);
    }, []);

    const [sliderValue, setSliderValue] = useState(volume);

    const throttledVolume = useThrottledValue(sliderValue, 100);

    // Sync throttled value to actual volume
    useEffect(() => {
        setVolume(throttledVolume);
    }, [throttledVolume, setVolume]);

    // Sync external volume changes to local state
    useEffect(() => {
        setSliderValue(volume);
    }, [volume]);

    const handleVolumeDown = useCallback(() => {
        decreaseVolume(volumeWheelStep);
    }, [decreaseVolume, volumeWheelStep]);

    const handleVolumeUp = useCallback(() => {
        increaseVolume(volumeWheelStep);
    }, [increaseVolume, volumeWheelStep]);

    const handleVolumeSlider = useCallback((e: number) => {
        setSliderValue(e);
    }, []);

    const handleMute = useCallback(() => {
        mediaToggleMute();
    }, [mediaToggleMute]);

    const handleVolumeWheel = useCallback(
        (e: WheelEvent<HTMLButtonElement | HTMLDivElement>) => {
            let volumeToSet;
            if (e.deltaY > 0 || e.deltaX > 0) {
                volumeToSet = Math.max(0, volume - volumeWheelStep);
            } else {
                volumeToSet = Math.min(100, volume + volumeWheelStep);
            }

            setVolume(volumeToSet);
        },
        [setVolume, volume, volumeWheelStep],
    );

    const handleVolumeDownThrottled = useThrottledCallback(handleVolumeDown, 100);
    const handleVolumeUpThrottled = useThrottledCallback(handleVolumeUp, 100);

    useHotkeys([
        [bindings.volumeDown.isGlobal ? '' : bindings.volumeDown.hotkey, handleVolumeDownThrottled],
        [bindings.volumeUp.isGlobal ? '' : bindings.volumeUp.hotkey, handleVolumeUpThrottled],
        [bindings.volumeMute.isGlobal ? '' : bindings.volumeMute.hotkey, handleMute],
    ]);

    return (
        <>
            <ContextMenu>
                <ContextMenu.Target>
                    {/*
                     * ActionIcon renders a Mantine Tooltip wrapper, which does not
                     * forward the onContextMenu/ref that Radix injects via asChild to
                     * the underlying button. Wrap in a real DOM node so right-click
                     * reliably opens the menu.
                     */}
                    <div style={{ alignItems: 'center', display: 'flex' }}>
                        <ActionIcon
                            icon={muted ? 'volumeMute' : volume > 50 ? 'volumeMax' : 'volumeNormal'}
                            iconProps={{
                                color: muted ? 'muted' : undefined,
                                size: 'xl',
                            }}
                            onClick={(e) => {
                                e.stopPropagation();
                                handleMute();
                            }}
                            onWheel={handleVolumeWheel}
                            size="sm"
                            tooltip={{
                                label: muted ? t('player.muted') : volume,
                                openDelay: 0,
                            }}
                            variant="subtle"
                        />
                    </div>
                </ContextMenu.Target>
                <ContextMenu.Content>
                    {audioDevices.length === 0 ? (
                        <ContextMenu.Item isSelected onSelect={() => {}}>
                            {t('setting.audioDeviceDefault', { defaultValue: 'System default' })}
                        </ContextMenu.Item>
                    ) : (
                        audioDevices.map((device) => (
                            <ContextMenu.Item
                                isSelected={device.value === currentAudioDeviceId}
                                key={device.value}
                                onSelect={() => handleSelectAudioDevice(device.value)}
                            >
                                {device.label || device.value}
                            </ContextMenu.Item>
                        ))
                    )}
                </ContextMenu.Content>
            </ContextMenu>
            {!hideInlineSlider ? (
                <div data-volume-slider="true" style={{ alignItems: 'center', display: 'flex' }}>
                    <CustomPlayerbarSlider
                        max={100}
                        min={0}
                        onChange={handleVolumeSlider}
                        onClick={(e) => {
                            e.stopPropagation();
                        }}
                        onWheel={handleVolumeWheel}
                        size={6}
                        value={sliderValue}
                        w={effectiveVolumeWidth}
                    />
                </div>
            ) : null}
        </>
    );
};
