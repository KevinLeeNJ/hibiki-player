import clsx from 'clsx';

import styles from './item-row-play-controls.module.css';

import {
    LONG_PRESS_PLAY_BEHAVIOR,
    PlayTooltip,
} from '/@/renderer/features/shared/components/play-button-group';
import { usePlayButtonClick } from '/@/renderer/features/shared/hooks/use-play-button-click';
import { ActionIcon, ActionIconGroup } from '/@/shared/components/action-icon/action-icon';
import { Play } from '/@/shared/types/types';

interface ItemRowPlayControlsProps {
    className?: string;
    disabled?: boolean;
    onPlay: (playType: Play) => void;
}

const actions = [
    [Play.NOW, 'mediaPlay'],
    [Play.NEXT, 'mediaPlayNext'],
    [Play.LAST, 'mediaPlayLast'],
] as const;

export function PlayActions({
    className,
    ...props
}: ItemRowPlayControlsProps & { muteTooltip?: boolean }) {
    return (
        <ActionIconGroup className={className}>
            {actions.map((action) => (
                <PlayAction action={action} key={action[0]} {...props} />
            ))}
        </ActionIconGroup>
    );
}

function PlayAction({
    action: [type, icon],
    disabled,
    muteTooltip,
    onPlay,
}: ItemRowPlayControlsProps & {
    action: (typeof actions)[number];
    muteTooltip?: boolean;
}) {
    const { handlers, props } = usePlayButtonClick({
        disabled,
        onClick: () => onPlay(type),
        onLongPress: () => onPlay(LONG_PRESS_PLAY_BEHAVIOR[type]),
    });

    return (
        <PlayTooltip disabled={muteTooltip} type={type}>
            <ActionIcon
                icon={icon}
                iconProps={{ size: 'md' }}
                size="xs"
                variant="subtle"
                {...handlers}
                {...props}
            />
        </PlayTooltip>
    );
}

export const ItemRowPlayControls = ({ className, ...props }: ItemRowPlayControlsProps) => (
    <PlayActions
        className={clsx(styles.controls, className)}
        muteTooltip={props.disabled}
        {...props}
    />
);
