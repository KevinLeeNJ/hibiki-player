import type { IconBaseProps } from 'react-icons';

import { LuAudioLines, LuDisc3, LuFolderClosed } from 'react-icons/lu';

import { ServerType } from '/@/shared/types/domain-types';

function JellyfinIcon({ size, ...props }: IconBaseProps) {
    return (
        <svg
            fill="none"
            height={size}
            stroke="currentColor"
            strokeLinejoin="round"
            viewBox="0 0 24 24"
            width={size}
            {...props}
        >
            <path d="M10.4 3.7a1.85 1.85 0 0 1 3.2 0l8 14a1.85 1.85 0 0 1-1.6 2.8H4a1.85 1.85 0 0 1-1.6-2.8z" />
            <path d="m12 10 3.4 6H8.6z" />
        </svg>
    );
}

export const SERVER_TYPES = {
    [ServerType.JELLYFIN]: { Icon: JellyfinIcon, name: 'Jellyfin' },
    [ServerType.LOCAL]: { Icon: LuFolderClosed, name: 'Local' },
    [ServerType.NAVIDROME]: { Icon: LuDisc3, name: 'Navidrome' },
    [ServerType.SUBSONIC]: { Icon: LuAudioLines, name: 'OpenSubsonic' },
};

interface ServerIconProps {
    className?: string;
    label?: string;
    size?: number | string;
    type: ServerType;
}

export function ServerIcon({ className, label, size = '1em', type }: ServerIconProps) {
    const { Icon } = SERVER_TYPES[type] ?? SERVER_TYPES[ServerType.SUBSONIC];
    return (
        <Icon
            aria-hidden={!label}
            aria-label={label}
            className={className}
            role={label ? 'img' : undefined}
            size={size}
            strokeWidth={1.65}
        />
    );
}
