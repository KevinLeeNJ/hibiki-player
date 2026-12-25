import { CSSProperties, ReactNode } from 'react';

import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Text } from '/@/shared/components/text/text';
import { PlayerType } from '/@/shared/types/types';

export interface LinkageNoticeProps {
    actionLabel?: string;
    message: ReactNode;
    onAction?: () => void;
    onSecondaryAction?: () => void;
    secondaryActionLabel?: string;
}

const NOTICE_STYLE: CSSProperties = {
    alignItems: 'center',
    background: 'var(--lg-surface-subtle, rgb(128 128 128 / 10%))',
    border: '1px solid var(--lg-border-hairline, rgb(128 128 128 / 22%))',
    borderRadius: 'var(--lg-radius-sm, 8px)',
    display: 'flex',
    flexWrap: 'wrap',
    gap: '0.5rem',
    justifyContent: 'space-between',
    padding: '0.45rem 0.65rem',
};

export const LinkageNotice = ({
    actionLabel,
    message,
    onAction,
    onSecondaryAction,
    secondaryActionLabel,
}: LinkageNoticeProps) => (
    <div role="status" style={NOTICE_STYLE}>
        <Text isMuted size="xs" style={{ flex: '1 1 160px', lineHeight: 1.4 }}>
            {message}
        </Text>
        {(actionLabel || secondaryActionLabel) && (
            <Group gap="xs" wrap="nowrap">
                {actionLabel && onAction && (
                    <Button onClick={onAction} size="compact-xs" variant="default">
                        {actionLabel}
                    </Button>
                )}
                {secondaryActionLabel && onSecondaryAction && (
                    <Button onClick={onSecondaryAction} size="compact-xs" variant="subtle">
                        {secondaryActionLabel}
                    </Button>
                )}
            </Group>
        )}
    </div>
);

export const stopDlnaCast = async (): Promise<void> => {
    const bridge = isDesktop() ? getDesktopBridge() : null;
    try {
        await bridge?.dlnaPlayer?.disconnect();
    } catch {
        // Proceed switching back to local playback even if DLNA renderer already dropped.
    }
    const { useSettingsStore } = await import('/@/renderer/store/settings.store');
    useSettingsStore.getState().actions.setSettings({
        playback: { type: PlayerType.LOCAL },
    });
    bridge?.ipc?.send('settings-set', {
        property: 'playbackType',
        value: PlayerType.LOCAL,
    });
};
