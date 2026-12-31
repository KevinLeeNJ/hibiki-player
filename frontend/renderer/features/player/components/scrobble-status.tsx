import formatDuration from 'format-duration';
import { useTranslation } from 'react-i18next';

import { classifyScrobbleTrack } from '/@/renderer/features/player/hooks/streaming-scrobble-reporter';
import {
    invokeScrobbleForceSubmit,
    invokeScrobbleResetListenedState,
} from '/@/renderer/features/player/hooks/use-scrobble';
import { LinkageNotice } from '/@/renderer/features/settings/components/primitives/linkage-notice';
import { openSettingsModal } from '/@/renderer/features/settings/utils/open-settings-modal';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import {
    ScrobbleMinimumMode,
    useAppStore,
    useAppStoreActions,
    useCurrentServer,
    usePlayerSong,
    usePlayerTimestamp,
    useScrobbleDebugSnapshot,
    useSettingsStore,
} from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { HoverCard } from '/@/shared/components/hover-card/hover-card';
import { Icon } from '/@/shared/components/icon/icon';
import { Progress } from '/@/shared/components/progress/progress';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { PlaybackSelectors } from '/@/shared/constants/playback-selectors';
import { ServerType } from '/@/shared/types/domain-types';

const scrobbleProgressProps = {
    'aria-hidden': true,
    color: 'var(--theme-colors-primary)',
    size: 'xs' as const,
};

const clampPct = (n: number) => Math.min(100, Math.max(0, n));

const capForDisplay = (value: number, limit: number) =>
    limit > 0 ? Math.min(value, limit) : value;

const progressTowardLimit = (current: number, limit: number) =>
    limit > 0 ? clampPct((current / limit) * 100) : 0;

const PLATFORM_LABEL_KEY: Record<string, string> = {
    bili: 'setting.bilibili',
    kg: 'setting.kugou',
    tx: 'setting.qqMusic',
    wy: 'setting.netease',
};

const ScrobbleConditionProgress = ({ value }: { value: number }) => (
    <Progress {...scrobbleProgressProps} value={value} w="100%" />
);

export const ScrobbleStatus = () => {
    const { t } = useTranslation();
    const libraryScrobbleEnabled = useSettingsStore((state) => state.playback.scrobble.enabled);
    const streamingScrobbleEnabled = useSettingsStore(
        (state) => state.playback.scrobble.streamingEnabled ?? state.playback.scrobble.enabled,
    );
    const scrobbleMinimumMode = useSettingsStore((state) => state.playback.scrobble.minimumMode);
    const privateMode = useAppStore((state) => state.privateMode);
    const { setPrivateMode } = useAppStoreActions();
    const currentServer = useCurrentServer();
    const currentSong = usePlayerSong();
    const snapshot = useScrobbleDebugSnapshot();
    const formattedTime = formatDuration(usePlayerTimestamp() * 1000 || 0);

    const trackKind = currentSong
        ? classifyScrobbleTrack(currentSong)
        : currentServer?.type === ServerType.LOCAL
          ? 'local'
          : 'remote';
    const isRemoteTrack =
        trackKind === 'remote' && Boolean(currentServer && currentServer.type !== ServerType.LOCAL);
    const hasStreamingBridge = Boolean(getDesktopBridge()?.hostBridge?.streaming);
    const canScrobbleTrack = isRemoteTrack || hasStreamingBridge;
    const isTrackScrobbleEnabled =
        (isRemoteTrack && libraryScrobbleEnabled) ||
        (hasStreamingBridge && streamingScrobbleEnabled);
    const hookInactive = privateMode || !canScrobbleTrack || !isTrackScrobbleEnabled;

    const hasStreamingFailure =
        Boolean(snapshot.streamingError) ||
        snapshot.streamingResults.some((r) => !r.ok && !r.unmatched);
    const dotColor = !snapshot.submitted
        ? 'transparent'
        : hasStreamingFailure
          ? 'error'
          : 'primary';

    const listenedSecRaw = snapshot.listenedMs / 1000;
    const listenedSecDisplay = snapshot.submitted
        ? snapshot.targetDurationSec
        : capForDisplay(listenedSecRaw, snapshot.targetDurationSec);

    const listenPercentOfTrackRaw =
        snapshot.trackDurationMs > 0 ? (snapshot.listenedMs / snapshot.trackDurationMs) * 100 : 0;
    const listenPercentDisplay = snapshot.submitted
        ? snapshot.targetPercentage
        : capForDisplay(listenPercentOfTrackRaw, snapshot.targetPercentage);

    const durationConditionPct = progressTowardLimit(
        listenedSecDisplay,
        snapshot.targetDurationSec,
    );
    const percentConditionPct = progressTowardLimit(
        listenPercentDisplay,
        snapshot.targetPercentage,
    );
    const showDurationCondition =
        scrobbleMinimumMode === ScrobbleMinimumMode.SECONDS ||
        scrobbleMinimumMode === ScrobbleMinimumMode.BOTH;
    const showPercentageCondition =
        scrobbleMinimumMode === ScrobbleMinimumMode.PERCENTAGE ||
        scrobbleMinimumMode === ScrobbleMinimumMode.BOTH;

    return (
        <HoverCard openDelay={500} position="top" width={280}>
            <HoverCard.Target>
                <Group
                    align="center"
                    aria-label={`${t('player.scrobble')}, ${formattedTime}`}
                    fz="xs"
                    gap="sm"
                    justify="center"
                    onClick={(e) => e.stopPropagation()}
                    style={{ userSelect: 'none' }}
                    wrap="nowrap"
                >
                    <Icon
                        aria-hidden
                        color={dotColor}
                        fill={dotColor}
                        icon="circle"
                        size="0.375rem"
                    />
                    <Text
                        className={PlaybackSelectors.elapsedTime}
                        fw={600}
                        fz="inherit"
                        isMuted
                        isNoSelect
                        style={{ userSelect: 'none' }}
                    >
                        {formattedTime}
                    </Text>
                </Group>
            </HoverCard.Target>
            <HoverCard.Dropdown onClick={(e) => e.stopPropagation()}>
                <Stack gap="md" p="sm">
                    {hookInactive ? (
                        privateMode ? (
                            <LinkageNotice
                                actionLabel={t('linkage.disablePrivateMode')}
                                message={t('linkage.scrobblePausedPrivateMode')}
                                onAction={() => setPrivateMode(false)}
                            />
                        ) : !canScrobbleTrack ? (
                            <LinkageNotice message={t('linkage.scrobbleRemoteOnly')} />
                        ) : (
                            <LinkageNotice
                                actionLabel={t('linkage.enableScrobble')}
                                message={t('linkage.scrobbleDisabled')}
                                onAction={() =>
                                    openSettingsModal({
                                        sectionId: 'online-scrobble',
                                        tab: 'online',
                                    })
                                }
                            />
                        )
                    ) : (
                        <>
                            {showDurationCondition && (
                                <Stack gap="xs">
                                    <Text size="xs">
                                        {`${listenedSecDisplay.toFixed(1)}s / ${snapshot.targetDurationSec}s`}
                                    </Text>
                                    <ScrobbleConditionProgress value={durationConditionPct} />
                                </Stack>
                            )}
                            {showPercentageCondition && (
                                <Stack gap="xs">
                                    <Text size="xs">
                                        {`${listenPercentDisplay.toFixed(1)}% / ${snapshot.targetPercentage}%`}
                                    </Text>
                                    <ScrobbleConditionProgress value={percentConditionPct} />
                                </Stack>
                            )}
                            <Group gap="xs" grow wrap="nowrap">
                                <Button
                                    disabled={!snapshot.songId}
                                    onClick={() => invokeScrobbleResetListenedState()}
                                    size="xs"
                                    variant="outline"
                                >
                                    {t('common.reset')}
                                </Button>
                                <Button
                                    disabled={!snapshot.songId || snapshot.submitted}
                                    onClick={() => invokeScrobbleForceSubmit()}
                                    size="xs"
                                    variant="filled"
                                >
                                    {t('player.scrobbleForceSubmit')}
                                </Button>
                            </Group>
                            {(snapshot.streamingSyncing ||
                                snapshot.streamingError ||
                                snapshot.streamingResults.length > 0) && (
                                <Stack gap={4}>
                                    <Text fw={600} isMuted size="xs">
                                        {t('player.scrobbleStreamingSync')}
                                    </Text>
                                    {snapshot.streamingSyncing && (
                                        <Text isMuted size="xs">
                                            {t('player.scrobbleSyncing')}
                                        </Text>
                                    )}
                                    {snapshot.streamingError && (
                                        <Text
                                            size="xs"
                                            style={{ color: 'var(--theme-colors-state-error)' }}
                                        >
                                            {snapshot.streamingError}
                                        </Text>
                                    )}
                                    {snapshot.streamingResults.map((result) => (
                                        <Group
                                            gap="xs"
                                            justify="space-between"
                                            key={result.platform}
                                            wrap="nowrap"
                                        >
                                            <Text size="xs">
                                                {t(
                                                    PLATFORM_LABEL_KEY[result.platform] ??
                                                        result.platform,
                                                )}
                                            </Text>
                                            <Text
                                                isMuted={result.ok || result.unmatched}
                                                size="xs"
                                                style={
                                                    result.ok || result.unmatched
                                                        ? undefined
                                                        : {
                                                              color: 'var(--theme-colors-state-error)',
                                                          }
                                                }
                                                truncate
                                            >
                                                {result.unmatched
                                                    ? t('player.scrobbleUnmatched')
                                                    : result.ok
                                                      ? t('player.scrobbleSynced')
                                                      : (result.error ??
                                                        t('player.scrobbleFailed'))}
                                            </Text>
                                        </Group>
                                    ))}
                                </Stack>
                            )}
                        </>
                    )}
                </Stack>
            </HoverCard.Dropdown>
        </HoverCard>
    );
};
