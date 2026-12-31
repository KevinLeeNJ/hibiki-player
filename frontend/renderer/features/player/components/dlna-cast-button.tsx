import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { DlnaDevice, GroupMember } from './dlna/types';

import { playerHandoff } from '../audio-player/engine/player-handoff';

import { DeviceList } from '/@/renderer/features/player/components/dlna/device-list';
import { GroupBuilder } from '/@/renderer/features/player/components/dlna/group-builder';
import { SpeakerPropertiesButton } from '/@/renderer/features/player/components/dlna/speaker-properties-button';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import {
    usePlaybackType,
    usePlayerActions,
    usePlayerStore,
    usePlayerVolume,
    useSettingsStore,
    useSettingsStoreActions,
} from '/@/renderer/store';
import { useTimestampStoreBase } from '/@/renderer/store/timestamp.store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { AppIcon } from '/@/shared/components/icon/icon';
import { Paper } from '/@/shared/components/paper/paper';
import { Popover } from '/@/shared/components/popover/popover';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { PlayerStatus, PlayerType } from '/@/shared/types/types';

const dlnaPlayer = isDesktop() ? (getDesktopBridge()?.dlnaPlayer ?? null) : null;
const dlnaPlayerListener = isDesktop() ? (getDesktopBridge()?.dlnaPlayerListener ?? null) : null;

type Screen = 'connected' | 'connecting' | 'expand-group' | 'group' | 'group-build' | 'idle';

function isSonosDevice(device: DlnaDevice): boolean {
    return device.id.toUpperCase().includes('RINCON');
}

export const DlnaCastButton = () => {
    const { setSettings } = useSettingsStoreActions();
    const { t } = useTranslation();
    const { mediaPause, setVolume } = usePlayerActions();
    const volume = usePlayerVolume();
    const playbackType = usePlaybackType();
    const previousLocalVolume = useSettingsStore((state) => state.playback.previousLocalVolume);
    const previousPlayerType = useSettingsStore((state) => state.playback.previousPlayerType);

    const [screen, setScreen] = useState<Screen>('idle');
    const [showPopover, setShowPopover] = useState(false);
    const [devices, setDevices] = useState<DlnaDevice[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [connectedDeviceName, setConnectedDeviceName] = useState('');
    const [groupMemberList, setGroupMemberList] = useState<GroupMember[]>([]);
    const [isShiftDown, setIsShiftDown] = useState(false);
    const coordinatorRef = useRef<DlnaDevice | null>(null);

    const previousPlayerTypeRef = useRef<PlayerType>(
        playbackType === PlayerType.DLNA ? PlayerType.LOCAL : playbackType,
    );

    const isConnected = playbackType === PlayerType.DLNA;
    const hasSonosDevices = devices.some(isSonosDevice);
    useEffect(() => {
        if (!showPopover) return;
        const onKey = (e: KeyboardEvent) => setIsShiftDown(e.shiftKey);
        window.addEventListener('keydown', onKey);
        window.addEventListener('keyup', onKey);
        return () => {
            window.removeEventListener('keydown', onKey);
            window.removeEventListener('keyup', onKey);
            setIsShiftDown(false);
        };
    }, [showPopover]);
    useEffect(() => {
        if (!dlnaPlayerListener) return;
        const handler = (
            _: unknown,
            payload: { message: string; type: 'error' | 'info' | 'warning' },
        ) => {
            if (payload.type === 'error') {
                toast.error({ message: payload.message });
            } else if (payload.type === 'warning') {
                toast.warn?.({ message: payload.message });
            } else {
                toast.info?.({ message: payload.message });
            }
        };
        return dlnaPlayerListener.rendererDlnaToast(handler);
    }, []);

    useEffect(() => {
        if (!dlnaPlayerListener) return;
        const handleGroupState = (_: unknown, state: GroupMember[]) => {
            setGroupMemberList(state);
            if (state.length > 1) {
                setScreen('group');
                setConnectedDeviceName(t('dlna.castingToGroup', { count: state.length }));
            } else if (state.length === 1) {
                setScreen('connected');
                setConnectedDeviceName(state[0].device.name);
                coordinatorRef.current = state[0].device as DlnaDevice;
            } else {
                if (coordinatorRef.current) {
                    setScreen('connected');
                    setConnectedDeviceName(coordinatorRef.current.name);
                    setGroupMemberList([
                        { device: coordinatorRef.current, isCoordinator: true, volume: 50 },
                    ]);
                }
            }
        };
        return dlnaPlayerListener.rendererDlnaGroupState(handleGroupState);
    }, [t]);
    useEffect(() => {
        if (!dlnaPlayerListener) return;
        const handleDiscoveryUpdate = (_: unknown, updated: DlnaDevice[]) => {
            setDevices((current) => {
                if (screen !== 'idle') return current;
                const hasNewGroups = updated.some((d) => d.groupMembers);
                if (!hasNewGroups) return current;
                return updated;
            });
        };
        return dlnaPlayerListener.rendererDlnaDiscoveryUpdate(handleDiscoveryUpdate);
    }, [screen]);

    const handleDiscover = useCallback(async () => {
        if (!dlnaPlayer) return;
        setDevices([]);
        setIsLoading(true);
        try {
            setDevices(await dlnaPlayer.discover());
        } catch {
            setDevices([]);
        } finally {
            setIsLoading(false);
        }
    }, []);

    const refreshGroupState = useCallback(async () => {
        if (!dlnaPlayer) return;
        try {
            setGroupMemberList(await dlnaPlayer.getGroupState());
        } catch {
            // Catch
        }
    }, []);

    const showGroup = useCallback(
        (members: GroupMember[]) => {
            setGroupMemberList(members);
            setConnectedDeviceName(t('dlna.castingToGroup', { count: members.length }));
            setScreen('group');
        },
        [t],
    );

    const addMembers = useCallback(
        async (selected: DlnaDevice[], coordinator: DlnaDevice, members: GroupMember[]) => {
            if (!dlnaPlayer) return;
            for (const member of selected.filter((d) => d.id !== coordinator.id)) {
                const r = await dlnaPlayer.addGroupMember(member);
                if (r.success) {
                    members.push({ device: member, isCoordinator: false, volume: 50 });
                } else {
                    toast.error({
                        message: t('dlna.group.failedToAddMessage', { name: member.name }),
                        title: t('dlna.group.failedToAddTitle'),
                    });
                }
            }
            showGroup(members);
        },
        [showGroup, t],
    );

    const connect = useCallback(
        async (device: DlnaDevice, selected?: DlnaDevice[]) => {
            if (!dlnaPlayer || (selected && selected.length < 2)) return;
            const currentTimestamp = useTimestampStoreBase.getState().timestamp;
            const localWasPlaying =
                usePlayerStore.getState().player.status === PlayerStatus.PLAYING;
            playerHandoff.pendingDlnaSeek = localWasPlaying ? currentTimestamp : -1;
            playerHandoff.deviceAlreadyPlaying = false;
            playerHandoff.deviceWasPaused = false;
            if (playbackType !== PlayerType.DLNA) {
                previousPlayerTypeRef.current = playbackType;
            }
            setScreen('connecting');
            const result = await dlnaPlayer.connect(device);
            if (!result.success) {
                playerHandoff.pendingDlnaSeek = -1;
                setScreen(selected ? 'group-build' : 'idle');
                return;
            }

            const setCoordinator = () => {
                coordinatorRef.current = device;
                setVolume(result.volume);
            };
            if (!selected) setCoordinator();
            if (
                !localWasPlaying &&
                result.currentUri &&
                result.currentTransportState !== 'STOPPED'
            ) {
                if (result.currentTransportState === 'PAUSED_PLAYBACK') {
                    playerHandoff.deviceAlreadyPlaying = true;
                    playerHandoff.deviceWasPaused = true;
                } else {
                    playerHandoff.pendingDlnaSeek = -1;
                    playerHandoff.deviceAlreadyPlaying = true;
                    playerHandoff.deviceWasPaused = false;
                }
            }

            if (selected) setCoordinator();
            setSettings({
                playback: {
                    previousLocalVolume: volume,
                    previousPlayerType:
                        playbackType !== PlayerType.DLNA ? playbackType : PlayerType.LOCAL,
                    type: PlayerType.DLNA,
                },
            });
            getDesktopBridge()?.ipc?.send('settings-set', {
                property: 'playbackType',
                value: PlayerType.DLNA,
            });

            const first = { device, isCoordinator: true, volume: result.volume };
            if (selected) {
                await addMembers(selected, device, [first]);
            } else if (device.groupMembers && device.groupMembers.length > 1) {
                showGroup(
                    device.groupMembers.map((m) => ({
                        device: m as DlnaDevice,
                        isCoordinator: m.id === device.id,
                        volume: m.id === device.id ? result.volume : 50,
                    })),
                );
            } else {
                setConnectedDeviceName(device.name);
                setGroupMemberList([first]);
                setScreen('connected');
            }
        },
        [addMembers, setSettings, setVolume, playbackType, showGroup, volume],
    );

    const handleSelect = useCallback((device: DlnaDevice) => connect(device), [connect]);
    const handleGroupConfirm = useCallback(
        (selected: DlnaDevice[], coordinator: DlnaDevice) => connect(coordinator, selected),
        [connect],
    );
    const handleExpandGroupConfirm = useCallback(
        (selected: DlnaDevice[], coordinator: DlnaDevice) =>
            addMembers(selected, coordinator, [...groupMemberList]),
        [addMembers, groupMemberList],
    );

    const handleRemoveMember = useCallback(
        async (deviceId: string) => {
            if (!dlnaPlayer) return;
            await dlnaPlayer.removeGroupMember(deviceId);
            setGroupMemberList((prev) => {
                const next = prev.filter((m) => m.device.id !== deviceId);
                if (next.length === 1) {
                    setConnectedDeviceName(next[0].device.name);
                    setScreen('connected');
                } else {
                    setConnectedDeviceName(t('dlna.castingToGroup', { count: next.length }));
                }
                return next;
            });
        },
        [t],
    );

    const handleDisconnect = useCallback(async () => {
        if (!dlnaPlayer) return;
        const position = await dlnaPlayer.getPosition();
        if (position > 0) playerHandoff.pendingLocalSeek = position;

        if (isShiftDown) {
            await dlnaPlayer.disconnectPassive();
            mediaPause?.();
        } else {
            await dlnaPlayer.disconnect();
        }

        setScreen('idle');
        setConnectedDeviceName('');
        setGroupMemberList([]);
        coordinatorRef.current = null;
        setShowPopover(false);
        const nextType =
            previousPlayerTypeRef.current === PlayerType.DLNA
                ? PlayerType.LOCAL
                : previousPlayerTypeRef.current;
        setSettings({ playback: { type: nextType } });
        getDesktopBridge()?.ipc?.send('settings-set', {
            property: 'playbackType',
            value: nextType,
        });
        if (previousLocalVolume !== undefined) setVolume(previousLocalVolume);
        setDevices([]);
        void handleDiscover();
    }, [setSettings, setVolume, previousLocalVolume, handleDiscover, mediaPause, isShiftDown]);

    useEffect(() => {
        if (previousLocalVolume !== undefined) {
            const typeToRestore =
                previousPlayerType === PlayerType.DLNA
                    ? PlayerType.LOCAL
                    : (previousPlayerType ?? previousPlayerTypeRef.current);
            setSettings({
                playback: {
                    previousLocalVolume: undefined,
                    previousPlayerType: undefined,
                    type: typeToRestore,
                },
            });
            getDesktopBridge()?.ipc?.send('settings-set', {
                property: 'playbackType',
                value: typeToRestore,
            });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    if (!isDesktop()) return null;

    const expandGroupDevices = devices.filter(
        (d) =>
            d.id === coordinatorRef.current?.id ||
            (isSonosDevice(d) &&
                !d.groupMembers &&
                !groupMemberList.some((m) => m.device.id === d.id)),
    );

    return (
        <Popover onChange={setShowPopover} opened={showPopover} position="top">
            <Popover.Target>
                <ActionIcon
                    icon="cast"
                    iconProps={{ color: isConnected ? 'primary' : undefined, size: 'lg' }}
                    onClick={(e) => {
                        e.stopPropagation();
                        const opening = !showPopover;
                        setShowPopover(opening);
                        if (opening) {
                            if (!isConnected) {
                                setScreen('idle');
                                void handleDiscover();
                            } else {
                                void refreshGroupState();
                            }
                        }
                    }}
                    size="sm"
                    tooltip={{
                        label: isConnected
                            ? screen === 'group'
                                ? t('dlna.castingToGroup', { count: groupMemberList.length })
                                : t('dlna.castingToDevice', { name: connectedDeviceName })
                            : t('dlna.castToDevice'),
                        openDelay: 0,
                    }}
                    variant="subtle"
                />
            </Popover.Target>

            <Popover.Dropdown
                onClick={(event) => event.stopPropagation()}
                p="sm"
                style={{ minWidth: 340 }}
            >
                <Paper p="md" radius="md">
                    {screen === 'connecting' && (
                        <Group p="sm">
                            <Spinner size="sm" />
                            <Text c="dimmed">{t('dlna.connecting')}</Text>
                        </Group>
                    )}
                    {screen === 'group-build' && (
                        <GroupBuilder
                            devices={devices}
                            isLoading={isLoading}
                            onCancel={() => setScreen('idle')}
                            onConfirm={handleGroupConfirm}
                            onRefresh={handleDiscover}
                        />
                    )}
                    {screen === 'expand-group' && coordinatorRef.current && (
                        <GroupBuilder
                            devices={expandGroupDevices}
                            isLoading={isLoading}
                            lockedCoordinator={coordinatorRef.current}
                            onCancel={() =>
                                setScreen(groupMemberList.length > 1 ? 'group' : 'connected')
                            }
                            onConfirm={handleExpandGroupConfirm}
                            onRefresh={handleDiscover}
                        />
                    )}
                    {screen === 'idle' && (
                        <>
                            <Text fw="600" pb="md" size="sm" ta="center">
                                {t('dlna.devices')}
                            </Text>
                            {devices
                                .filter((d) => d.groupMembers && d.groupMembers.length > 1)
                                .map((groupDevice) => (
                                    <button
                                        key={groupDevice.id}
                                        onClick={() => void handleSelect(groupDevice)}
                                        style={{
                                            background: 'transparent',
                                            border: 'none',
                                            borderRadius: 'var(--radius-sm)',
                                            cursor: 'pointer',
                                            display: 'block',
                                            marginBottom: 4,
                                            padding: '8px 10px',
                                            textAlign: 'left',
                                            width: '100%',
                                        }}
                                        type="button"
                                    >
                                        <Text fw={600} size="sm">
                                            {groupDevice.name}
                                        </Text>
                                        {groupDevice.groupMembers!.map((m) => (
                                            <Text
                                                c="dimmed"
                                                fw={m.id === groupDevice.id ? 700 : 400}
                                                key={m.id}
                                                size="xs"
                                                style={{ paddingLeft: 8 }}
                                            >
                                                {m.name}
                                            </Text>
                                        ))}
                                    </button>
                                ))}
                            <DeviceList
                                devices={devices.filter(
                                    (d) => !d.groupMembers || d.groupMembers.length <= 1,
                                )}
                                isLoading={isLoading}
                                onSelect={handleSelect}
                                showEmptyState={devices.length === 0}
                            />
                            {!isLoading && (
                                <Group gap="xs" mt="sm">
                                    <Button
                                        flex={
                                            hasSonosDevices && devices.length >= 2 ? 1 : undefined
                                        }
                                        fullWidth={!hasSonosDevices || devices.length < 2}
                                        leftSection={<AppIcon.refresh size={12} />}
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            void handleDiscover();
                                        }}
                                        size="xs"
                                        variant="outline"
                                    >
                                        {t('dlna.group.refresh')}
                                    </Button>
                                    {hasSonosDevices && devices.length >= 2 && (
                                        <Button
                                            flex={1}
                                            leftSection={<AppIcon.group size={12} />}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setScreen('group-build');
                                            }}
                                            size="xs"
                                            variant="outline"
                                        >
                                            {t('dlna.createGroup')}
                                        </Button>
                                    )}
                                </Group>
                            )}
                        </>
                    )}
                    {screen === 'connected' && (
                        <>
                            <Text fw="600" pb="md" size="sm" ta="center">
                                {t('dlna.nowCasting')}
                            </Text>

                            <Group justify="space-between">
                                <Text c="dimmed" size="sm">
                                    {connectedDeviceName}
                                </Text>
                                {coordinatorRef.current &&
                                    isSonosDevice(coordinatorRef.current) && (
                                        <SpeakerPropertiesButton
                                            deviceId={coordinatorRef.current.id}
                                            deviceName={coordinatorRef.current.name}
                                        />
                                    )}
                            </Group>
                        </>
                    )}
                    {screen === 'group' && (
                        <>
                            <Text fw="600" pb="md" size="sm" ta="center">
                                {t('dlna.group.title', { count: groupMemberList.length })}
                            </Text>

                            {groupMemberList.map((member) => (
                                <Group
                                    justify="space-between"
                                    key={member.device.id}
                                    px="sm"
                                    py={4}
                                >
                                    <Group>
                                        <Text
                                            c={member.isCoordinator ? 'primary' : undefined}
                                            size="sm"
                                        >
                                            {member.device.name}
                                        </Text>
                                        {member.isCoordinator && <AppIcon.star size={12} />}
                                    </Group>

                                    <Group gap="xs">
                                        {!member.isCoordinator && !member.device.isPair && (
                                            <Button
                                                color="red"
                                                onClick={() => handleRemoveMember(member.device.id)}
                                                size="compact-xs"
                                                style={{
                                                    color: 'var(--theme-colors-state-error)',
                                                }}
                                                variant="subtle"
                                            >
                                                {t('dlna.group.remove')}
                                            </Button>
                                        )}
                                        {isSonosDevice(member.device) && (
                                            <SpeakerPropertiesButton
                                                deviceId={member.device.id}
                                                deviceName={member.device.name}
                                            />
                                        )}
                                    </Group>
                                </Group>
                            ))}
                        </>
                    )}
                    {(screen === 'group' || screen === 'connected') && (
                        <>
                            <Group gap="xs" mt="sm">
                                {(screen === 'group' ||
                                    (coordinatorRef.current &&
                                        isSonosDevice(coordinatorRef.current))) && (
                                    <Button
                                        flex={1}
                                        leftSection={
                                            screen === 'connected' ? (
                                                <AppIcon.group size={12} />
                                            ) : undefined
                                        }
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            setScreen('expand-group');
                                            void handleDiscover();
                                        }}
                                        size="xs"
                                        variant="outline"
                                    >
                                        {screen === 'group'
                                            ? t('dlna.group.addSpeaker')
                                            : t('dlna.group.addToGroup')}
                                    </Button>
                                )}
                                <Button
                                    color={isShiftDown ? 'white' : 'red'}
                                    flex={1}
                                    onClick={handleDisconnect}
                                    size="xs"
                                    style={{
                                        color: isShiftDown
                                            ? undefined
                                            : 'var(--theme-colors-state-error)',
                                    }}
                                    variant="outline"
                                >
                                    {t('dlna.disconnect')}
                                </Button>
                            </Group>
                            <Text
                                c="dimmed"
                                mt={6}
                                size="xs"
                                style={{
                                    opacity: isShiftDown ? 0 : 1,
                                    textAlign: 'center',
                                    transition: 'opacity 150ms',
                                }}
                            >
                                {t('dlna.shiftDisconnectHint')}
                            </Text>
                        </>
                    )}
                </Paper>
            </Popover.Dropdown>
        </Popover>
    );
};
