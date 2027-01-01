import type { StreamingPlaylistPlatform } from '/@/shared/backend/streaming';

import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { useListContext } from '/@/renderer/context/list-context';
import { useAllOnlinePlaylists } from '/@/renderer/features/playlists/api/online-playlists';
import { OnlinePlaylistTracksView } from '/@/renderer/features/playlists/components/online-playlist-detail';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

interface OnlineFavoritesContentProps {
    onPlayRef?: (playFn: (() => void) | null) => void;
    onSearchTermChange?: (value: string) => void;
    platform: StreamingPlaylistPlatform;
    searchTerm?: string;
}

export function OnlineFavoritesContent({
    onPlayRef,
    onSearchTermChange,
    platform,
    searchTerm,
}: OnlineFavoritesContentProps) {
    const { t } = useTranslation();
    const { setItemCount } = useListContext();
    const { isLoading, likedByPlatform } = useAllOnlinePlaylists();
    const likedPlaylist = likedByPlatform[platform];

    useEffect(() => {
        if (!isLoading && !likedPlaylist) {
            setItemCount?.(0);
            onPlayRef?.(null);
        }
    }, [isLoading, likedPlaylist, onPlayRef, setItemCount]);

    if (isLoading) return <Spinner container />;

    if (!likedPlaylist) {
        return (
            <Stack align="center" justify="center" p="xl">
                <Text isMuted size="sm">
                    {t('page.favorites.onlineLikedMissing')}
                </Text>
            </Stack>
        );
    }

    return (
        <OnlinePlaylistTracksView
            isLikedView
            onPlayRef={onPlayRef}
            onSearchTermChange={onSearchTermChange}
            platform={platform}
            playlist={likedPlaylist}
            searchTerm={searchTerm}
            showSearchInput={false}
        />
    );
}
