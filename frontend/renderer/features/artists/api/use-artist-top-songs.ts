import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { artistsQueries } from './artists-api';
import {
    getMusicStreamingPlatforms,
    isOnlineArtistId,
    mergeSongs,
    parseOnlineArtistId,
} from './merge-streaming';

import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import * as rendererStore from '/@/renderer/store';
import { useCurrentServer } from '/@/renderer/store/auth.store';
import { StreamingPlatform } from '/@/shared/backend/streaming';
import { useLocalStorage } from '/@/shared/hooks/use-local-storage';
import { ServerType, Song, SongListSort, SortOrder } from '/@/shared/types/domain-types';

type Source = 'community' | 'personal';

const useSafeOnlineSearchSettings: () => {
    enabled?: boolean;
    mixIntoLibrary?: boolean;
    platforms?: StreamingPlatform[];
} =
    'useOnlineSearchSettings' in rendererStore &&
    typeof rendererStore.useOnlineSearchSettings === 'function'
        ? rendererStore.useOnlineSearchSettings
        : () => ({ enabled: true, mixIntoLibrary: true, platforms: undefined });

export function useArtistTopSongs(artistId: string, artist: string, onlineFallbackSongs?: Song[]) {
    const server = useCurrentServer();
    const serverId = server?.id;
    const onlineSearch = useSafeOnlineSearchSettings();
    const streaming = getDesktopBridge()?.hostBridge?.streaming;
    const isOnline = isOnlineArtistId(artistId);
    const parsedOnline = useMemo(
        () => (isOnline ? parseOnlineArtistId(artistId) : null),
        [artistId, isOnline],
    );
    const resolvedArtistName = (artist || parsedOnline?.name || '').trim();
    const allowOnlineMixing = isOnline || onlineSearch?.mixIntoLibrary !== false;
    const platforms = useMemo(
        () =>
            getMusicStreamingPlatforms(
                onlineSearch?.platforms,
                (onlineSearch?.enabled ?? true) && allowOnlineMixing,
            ),
        [allowOnlineMixing, onlineSearch?.enabled, onlineSearch?.platforms],
    );
    const [preference, setPreference] = useLocalStorage<Source>({
        defaultValue: 'community',
        key: 'album-artist-top-songs-query-type',
    });
    const enabled = Boolean(serverId && artistId && !isOnline);
    const local = server?.type === ServerType.LOCAL;
    const options = (type: Source) =>
        artistsQueries.topSongs({
            query: { artist, artistId, type },
            serverId,
        });
    const community = useQuery({
        ...options('community'),
        enabled: enabled && !local && (server?.type === ServerType.JELLYFIN || !!artist),
        retry: false,
    });
    const personal = useQuery({ ...options('personal'), enabled, retry: false });
    const hasProvidedOnlineSongs = Boolean(onlineFallbackSongs?.length);
    const onlineTop = useQuery({
        enabled: Boolean(
            streaming &&
            resolvedArtistName &&
            !hasProvidedOnlineSongs &&
            (parsedOnline?.platform === 'bili' || platforms.length > 0),
        ),
        gcTime: 1000 * 60 * 10,
        queryFn: async () => {
            if (parsedOnline?.platform === 'bili') {
                const detail = await streaming!.artistDetail({
                    artistId: parsedOnline.artistId,
                    limit: 25,
                    name: resolvedArtistName,
                    platform: 'bili',
                });
                return { errors: detail.errors, items: detail.topSongs };
            }
            return streaming!.artistTopSongs({
                limit: 25,
                name: resolvedArtistName,
                platforms,
            });
        },
        queryKey: [
            'streaming',
            'artistTopSongs',
            parsedOnline?.platform ?? 'all',
            resolvedArtistName.toLowerCase(),
            platforms.join(','),
        ],
        retry: false,
        staleTime: 1000 * 60 * 5,
    });

    const hasCommunity = !isOnline && !local && !!community.data?.items.length;
    const hasPersonal = !isOnline && !!personal.data?.items.length;
    const loading = !isOnline && (community.isLoading || personal.isLoading);
    const fallback = useArtistTracks(
        serverId,
        artistId,
        enabled && !loading && !hasCommunity && !hasPersonal,
    );
    const source =
        hasCommunity && (!hasPersonal || preference === 'community') ? 'community' : 'personal';
    const selected = source === 'community' ? community : personal;
    const songs = useMemo(() => {
        if (isOnline && onlineFallbackSongs?.length) {
            return onlineFallbackSongs;
        }
        const librarySongs = isOnline
            ? []
            : hasCommunity || hasPersonal
              ? selected.data?.items
              : fallback.data?.items;
        return mergeSongs(librarySongs ?? [], onlineTop.data?.items ?? [], undefined, 25);
    }, [
        fallback.data?.items,
        hasCommunity,
        hasPersonal,
        isOnline,
        onlineFallbackSongs,
        onlineTop.data?.items,
        selected.data?.items,
    ]);

    return {
        canSwitch: !isOnline && hasCommunity && hasPersonal,
        error: isOnline ? null : fallback.error,
        loading:
            !songs.length &&
            ((!isOnline && (loading || fallback.isLoading)) || onlineTop.isLoading),
        setPreference,
        songs,
        source,
    };
}

function useArtistTracks(serverId: string, artistId: string, enabled: boolean) {
    return useQuery({
        ...songsQueries.list({
            query: {
                artistIds: [artistId],
                limit: 25,
                sortBy: SongListSort.PLAY_COUNT,
                sortOrder: SortOrder.DESC,
                startIndex: 0,
            },
            serverId,
        }),
        enabled,
        retry: false,
    });
}
