import { useTranslation } from 'react-i18next';

import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { useCurrentServerId, usePlayButtonBehavior } from '/@/renderer/store';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { LibraryItem, Song } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

interface PlayActionProps {
    ids: string[];
    itemType: LibraryItem;
    songs?: Song[];
}

export const PlayAction = ({ ids, itemType, songs }: PlayActionProps) => {
    const { t } = useTranslation();
    const player = usePlayer();
    const serverId = useCurrentServerId();

    if (!ids.length) return null;
    const play = (mode: Play) => {
        if (songs) player.addToQueueByData(songs, mode);
        else if (serverId) player.addToQueueByFetch(serverId, ids, itemType, mode);
    };
    return <PlaySubmenu label={t('player.play')} play={play} />;
};

interface PlaySubmenuProps {
    disabled?: boolean;
    label: string;
    play: (mode: Play) => void;
    radio?: boolean;
}

export const PlaySubmenu = ({ disabled, label, play, radio }: PlaySubmenuProps) => {
    const { t } = useTranslation();
    const defaultMode = usePlayButtonBehavior();
    return (
        <ContextMenu.Submenu>
            <ContextMenu.SubmenuTarget>
                <ContextMenu.Item
                    disabled={disabled}
                    leftIcon={radio ? 'radio' : 'mediaPlay'}
                    onSelect={() => play(defaultMode)}
                    rightIcon="arrowRightS"
                >
                    {label}
                </ContextMenu.Item>
            </ContextMenu.SubmenuTarget>
            <ContextMenu.SubmenuContent>
                <ContextMenu.Item leftIcon="mediaPlay" onSelect={() => play(Play.NOW)}>
                    {t('player.play')}
                </ContextMenu.Item>
                <ContextMenu.Item leftIcon="mediaPlayNext" onSelect={() => play(Play.NEXT)}>
                    {t('player.addNext')}
                </ContextMenu.Item>
                <ContextMenu.Item leftIcon="mediaPlayLast" onSelect={() => play(Play.LAST)}>
                    {t('player.addLast')}
                </ContextMenu.Item>
                {!radio && (
                    <>
                        <ContextMenu.Divider />
                        <ContextMenu.Item
                            leftIcon="mediaShuffle"
                            onSelect={() => play(Play.SHUFFLE)}
                        >
                            {t('player.shuffle')}
                        </ContextMenu.Item>
                        <ContextMenu.Item
                            leftIcon="mediaPlayNext"
                            onSelect={() => play(Play.NEXT_SHUFFLE)}
                        >
                            {t('player.addNextShuffled')}
                        </ContextMenu.Item>
                        <ContextMenu.Item
                            leftIcon="mediaPlayLast"
                            onSelect={() => play(Play.LAST_SHUFFLE)}
                        >
                            {t('player.addLastShuffled')}
                        </ContextMenu.Item>
                    </>
                )}
            </ContextMenu.SubmenuContent>
        </ContextMenu.Submenu>
    );
};
