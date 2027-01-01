import { openContextModal } from '@mantine/modals';
import { CSSProperties, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './library-command-item.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { useEntityCover } from '/@/renderer/components/item-image/use-entity-cover';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    LONG_PRESS_PLAY_BEHAVIOR,
    PlayTooltip,
} from '/@/renderer/features/shared/components/play-button-group';
import { usePlayButtonClick } from '/@/renderer/features/shared/hooks/use-play-button-click';
import { useCurrentServer } from '/@/renderer/store';
import { ActionIcon, ActionIconGroup } from '/@/shared/components/action-icon/action-icon';
import { Flex } from '/@/shared/components/flex/flex';
import { Text } from '/@/shared/components/text/text';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { ExplicitStatus, LibraryItem, Song } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

const createPlayKeyDownHandler = (
    playType: Play,
    disabled: boolean,
    onPlay: (type: Play) => void,
) => {
    return (e: React.KeyboardEvent) => {
        if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            if (!disabled) {
                onPlay(playType);
            }
        } else if (e.key === 'Tab') {
            e.stopPropagation();
        }
    };
};

interface LibraryCommandItemProps {
    disabled?: boolean;
    explicitStatus?: ExplicitStatus | null;
    id: string;
    imageId: null | string;
    imageUrl: null | string;
    isHighlighted?: boolean;
    itemType: LibraryItem;
    song?: Song;
    subtitle?: string;
    title?: string;
}

export const LibraryCommandItem = ({
    disabled,
    explicitStatus,
    id,
    imageId,
    imageUrl,
    isHighlighted,
    itemType,
    song,
    subtitle,
    title,
}: LibraryCommandItemProps) => {
    const { addToQueueByData, addToQueueByFetch } = usePlayer();
    const server = useCurrentServer();
    const { t } = useTranslation();

    const handlePlay = useCallback(
        (playType: Play) => {
            if (!server.id) return;

            // Use addToQueueByData for songs when we have the song data
            if (itemType === LibraryItem.SONG && song) {
                addToQueueByData([song], playType);
            } else {
                addToQueueByFetch(server.id, [id], itemType, playType);
            }
        },
        [addToQueueByData, addToQueueByFetch, id, itemType, server.id, song],
    );

    const handleOpenPlaylistModal = useCallback(() => {
        const modalProps: {
            albumId?: string[];
            artistId?: string[];
            songId?: string[];
        } = {};

        switch (itemType) {
            case LibraryItem.ALBUM:
                modalProps.albumId = [id];
                break;
            case LibraryItem.ALBUM_ARTIST:
            case LibraryItem.ARTIST:
                modalProps.artistId = [id];
                break;
            case LibraryItem.QUEUE_SONG:
            case LibraryItem.SONG:
                modalProps.songId = [id];
                break;
            default:
                return;
        }

        openContextModal({
            innerProps: {
                ...modalProps,
            },
            modal: 'addToPlaylist',
            size: 'lg',
            title: t('page.contextMenu.addToPlaylist'),
        });
    }, [id, itemType, t]);

    const [isHovered, setIsHovered] = useState(false);
    const cover = useEntityCover({
        artistName: song?.artistName ?? subtitle,
        durationMs: song?.duration,
        enabled: Boolean(title),
        imageId,
        imageUrl,
        itemKey: `${itemType}:${id}:${imageId ?? ''}:${imageUrl ?? ''}`,
        itemType,
        name: title,
        priority: 'normal',
        uploadedImage: false,
    });

    const showControls = isHighlighted || isHovered;

    return (
        <Flex
            gap="xl"
            justify="space-between"
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
            style={{ height: '40px', width: '100%' }}
        >
            <div className={styles.itemGrid} style={{ '--item-height': '40px' } as CSSProperties}>
                <div className={styles.imageWrapper}>
                    <ItemImage
                        alt="cover"
                        blurHash={song?.blurHash}
                        className={styles.image}
                        explicitStatus={explicitStatus ?? song?.explicitStatus ?? null}
                        height={40}
                        itemType={itemType}
                        {...cover}
                        thumbHash={song?.thumbHash}
                        type="table"
                        width={40}
                    />
                </div>
                <div className={styles.metadataWrapper}>
                    <Text overflow="hidden">{title}</Text>
                    <Text isMuted overflow="hidden" size="sm">
                        {subtitle}
                    </Text>
                </div>
            </div>
            {showControls && (
                <ActionIconGroup className={styles.controls}>
                    {playActions.map(([type, icon]) => (
                        <PlayAction
                            disabled={disabled}
                            icon={icon}
                            key={type}
                            onPlay={handlePlay}
                            type={type}
                        />
                    ))}
                    <Tooltip disabled={disabled} label={t('action.addToPlaylist')}>
                        <ActionIcon
                            icon="playlistAdd"
                            onClick={(event) => {
                                event.stopPropagation();
                                event.preventDefault();
                                handleOpenPlaylistModal();
                            }}
                            onKeyDown={(e) => {
                                if (e.key === ' ' || e.key === 'Enter') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    if (!disabled) {
                                        handleOpenPlaylistModal();
                                    }
                                } else if (e.key === 'Tab') {
                                    e.stopPropagation();
                                }
                            }}
                            size="xs"
                            variant="default"
                        />
                    </Tooltip>
                </ActionIconGroup>
            )}
        </Flex>
    );
};

const playActions = [
    [Play.NOW, 'mediaPlay'],
    [Play.NEXT, 'mediaPlayNext'],
    [Play.LAST, 'mediaPlayLast'],
] as const;

function PlayAction({
    disabled,
    icon,
    onPlay,
    type,
}: {
    disabled?: boolean;
    icon: (typeof playActions)[number][1];
    onPlay: (type: Play) => void;
    type: (typeof playActions)[number][0];
}) {
    const { handlers, props } = usePlayButtonClick({
        onClick: () => onPlay(type),
        onLongPress: () => onPlay(LONG_PRESS_PLAY_BEHAVIOR[type]),
    });
    return (
        <PlayTooltip disabled={disabled} type={type}>
            <ActionIcon
                icon={icon}
                size="xs"
                variant="default"
                {...handlers}
                {...props}
                onKeyDown={createPlayKeyDownHandler(
                    type,
                    Boolean(disabled ?? props.disabled),
                    onPlay,
                )}
            />
        </PlayTooltip>
    );
}
