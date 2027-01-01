import type {
    StreamingPlaylist,
    StreamingPlaylistDetail,
    StreamingPlaylistPlatform,
    StreamingTrack,
} from '/@/shared/backend/streaming';

import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { streamingPlaylistToPlaylist } from '/@/renderer/features/search/utils/streaming-track-to-song';
import { useStreamingAuthStatuses } from '/@/renderer/features/settings/components/general/streaming-accounts-settings';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { toast } from '/@/shared/components/toast/toast';
import { buildLocalCoverCacheUrl } from '/@/shared/utils/cover-cache-url';

export const STREAMING_PLAYLIST_PLATFORMS: readonly StreamingPlaylistPlatform[] = [
    'wy',
    'tx',
    'kg',
];

export const onlinePlaylistsQueryKey = (platform: StreamingPlaylistPlatform) =>
    ['streaming', 'accountPlaylists', platform] as const;

export const onlinePlaylistTracksQueryKey = (
    platform: StreamingPlaylistPlatform,
    playlistId: string,
) => ['streaming', 'playlistTracks', platform, playlistId] as const;

export function isStreamingPlaylistPlatform(value: string): value is StreamingPlaylistPlatform {
    return value === 'wy' || value === 'tx' || value === 'kg';
}

export function parseOnlinePlaylistId(
    rawId?: null | string,
): null | { platform: StreamingPlaylistPlatform; playlistId: string } {
    if (!rawId) return null;
    let decoded = rawId;
    if (decoded.includes('%')) {
        try {
            decoded = decodeURIComponent(decoded);
        } catch {
            // Leave rawId as-is if malformed
        }
    }
    if (!decoded.startsWith('online:')) return null;
    const match = /^online:(wy|tx|kg):playlist:(.+)$/.exec(decoded);
    if (!match) return null;
    return {
        platform: match[1] as StreamingPlaylistPlatform,
        playlistId: match[2],
    };
}

export function parseOnlineTrackRef(
    item?: null | {
        _onlineSource?: { id: string; platform: string };
        _serverId?: null | string;
        id?: null | string;
    },
): null | { platform: StreamingPlaylistPlatform; trackId: string } {
    if (!item) return null;
    if (item._onlineSource && isStreamingPlaylistPlatform(item._onlineSource.platform)) {
        return {
            platform: item._onlineSource.platform,
            trackId: item._onlineSource.id,
        };
    }
    const id = item.id ?? '';
    const match = /^online:(wy|tx|kg):([^:]+)$/.exec(id);
    if (match) {
        return {
            platform: match[1] as StreamingPlaylistPlatform,
            trackId: match[2],
        };
    }
    return null;
}

export function resolveOnlineCoverUrl(
    coverUrl: null | string | undefined,
    cacheKey: string,
): null | string {
    if (!coverUrl) return null;
    return buildLocalCoverCacheUrl(coverUrl, cacheKey, getDesktopBridge()?.runtimeInfo, 'normal');
}

export function useAllOnlinePlaylists() {
    const loggedInPlatforms = useLoggedInPlaylistPlatforms();
    const streaming = isDesktop() ? getDesktopBridge()?.hostBridge?.streaming : undefined;

    const queries = useQueries({
        queries: loggedInPlatforms.map((platform) => ({
            enabled: Boolean(streaming),
            queryFn: async () => (await streaming?.accountPlaylists(platform)) ?? [],
            queryKey: onlinePlaylistsQueryKey(platform),
            staleTime: 60_000,
        })),
    });

    const isLoading = queries.some((q) => q.isLoading);

    const { likedByPlatform, nonLikedPlaylists } = useMemo(() => {
        const liked: Partial<Record<StreamingPlaylistPlatform, StreamingPlaylist>> = {};
        const regular: StreamingPlaylist[] = [];
        for (let i = 0; i < loggedInPlatforms.length; i += 1) {
            const platform = loggedInPlatforms[i];
            const items = queries[i]?.data ?? [];
            for (const pl of items) {
                if (pl.isLiked && !liked[platform]) {
                    liked[platform] = pl;
                } else {
                    regular.push(pl);
                }
            }
        }
        return { likedByPlatform: liked, nonLikedPlaylists: regular };
    }, [loggedInPlatforms, queries]);

    const nonLikedRows = useMemo(
        () =>
            nonLikedPlaylists.map((pl) =>
                streamingPlaylistToPlaylist(
                    pl,
                    resolveOnlineCoverUrl(pl.coverUrl, `pl:${pl.platform}:${pl.id}`),
                ),
            ),
        [nonLikedPlaylists],
    );

    return {
        isLoading,
        likedByPlatform,
        loggedInPlatforms,
        nonLikedPlaylists,
        nonLikedRows,
    };
}

export function useLikedTrackIdSet(platforms: readonly StreamingPlaylistPlatform[]) {
    const streaming = isDesktop() ? getDesktopBridge()?.hostBridge?.streaming : undefined;
    const { likedByPlatform } = useAllOnlinePlaylists();
    const activeEntries = useMemo(
        () =>
            platforms
                .map((platform) => ({
                    platform,
                    playlistId: likedByPlatform[platform]?.id,
                }))
                .filter(
                    (entry): entry is { platform: StreamingPlaylistPlatform; playlistId: string } =>
                        Boolean(entry.playlistId),
                ),
        [likedByPlatform, platforms],
    );

    const trackQueries = useQueries({
        queries: activeEntries.map(({ platform, playlistId }) => ({
            enabled: Boolean(streaming),
            queryFn: async (): Promise<StreamingPlaylistDetail | undefined> =>
                streaming?.playlistTracks(platform, playlistId),
            queryKey: onlinePlaylistTracksQueryKey(platform, playlistId),
            staleTime: 60_000,
        })),
    });

    return useMemo(() => {
        const likedKeys = new Set<string>();
        for (let i = 0; i < activeEntries.length; i += 1) {
            const platform = activeEntries[i].platform;
            const tracks: StreamingTrack[] = trackQueries[i]?.data?.tracks ?? [];
            for (const track of tracks) {
                likedKeys.add(`${platform}:${track.id}`);
            }
        }
        return likedKeys;
    }, [activeEntries, trackQueries]);
}

export function useLoggedInPlaylistPlatforms(): StreamingPlaylistPlatform[] {
    const { data: authStatuses } = useStreamingAuthStatuses();
    return useMemo(
        () => STREAMING_PLAYLIST_PLATFORMS.filter((p) => authStatuses?.[p]?.loggedIn),
        [authStatuses],
    );
}

export function useStreamingPlaylistMutations() {
    const { t } = useTranslation();
    const queryClient = useQueryClient();
    const requireStreaming = () => {
        const streaming = getDesktopBridge()?.hostBridge?.streaming;
        if (!streaming) throw new Error(t('error.genericError'));
        return streaming;
    };

    const showError = (err: unknown) => {
        toast.error({ message: err instanceof Error ? err.message : t('error.genericError') });
    };

    const createPlaylist = useMutation({
        mutationFn: ({ name, platform }: { name: string; platform: StreamingPlaylistPlatform }) =>
            requireStreaming().playlistCreate(platform, name),
        onError: showError,
        onSuccess: (_data, { platform }) => {
            void queryClient.invalidateQueries({ queryKey: onlinePlaylistsQueryKey(platform) });
        },
    });

    const renamePlaylist = useMutation({
        mutationFn: ({
            name,
            platform,
            playlistId,
        }: {
            name: string;
            platform: StreamingPlaylistPlatform;
            playlistId: string;
        }) => requireStreaming().playlistRename(platform, playlistId, name),
        onError: showError,
        onSuccess: (_data, { platform, playlistId }) => {
            void queryClient.invalidateQueries({ queryKey: onlinePlaylistsQueryKey(platform) });
            void queryClient.invalidateQueries({
                queryKey: onlinePlaylistTracksQueryKey(platform, playlistId),
            });
        },
    });

    const deletePlaylist = useMutation({
        mutationFn: ({
            platform,
            playlistId,
        }: {
            platform: StreamingPlaylistPlatform;
            playlistId: string;
        }) => requireStreaming().playlistDelete(platform, playlistId),
        onError: showError,
        onSuccess: (_data, { platform }) => {
            void queryClient.invalidateQueries({ queryKey: onlinePlaylistsQueryKey(platform) });
        },
    });

    const addTracks = useMutation({
        mutationFn: ({
            platform,
            playlistId,
            trackIds,
        }: {
            platform: StreamingPlaylistPlatform;
            playlistId: string;
            trackIds: string[];
        }) => requireStreaming().playlistAddTracks(platform, playlistId, trackIds),
        onError: showError,
        onSuccess: (_data, { platform, playlistId }) => {
            void queryClient.invalidateQueries({ queryKey: onlinePlaylistsQueryKey(platform) });
            void queryClient.invalidateQueries({
                queryKey: onlinePlaylistTracksQueryKey(platform, playlistId),
            });
        },
    });

    const removeTracks = useMutation({
        mutationFn: ({
            platform,
            playlistId,
            trackIds,
        }: {
            platform: StreamingPlaylistPlatform;
            playlistId: string;
            trackIds: string[];
        }) => requireStreaming().playlistRemoveTracks(platform, playlistId, trackIds),
        onError: showError,
        onSuccess: (_data, { platform, playlistId }) => {
            void queryClient.invalidateQueries({ queryKey: onlinePlaylistsQueryKey(platform) });
            void queryClient.invalidateQueries({
                queryKey: onlinePlaylistTracksQueryKey(platform, playlistId),
            });
        },
    });

    const likeTrack = useMutation({
        mutationFn: ({
            like,
            platform,
            trackId,
        }: {
            like: boolean;
            platform: StreamingPlaylistPlatform;
            trackId: string;
        }) => requireStreaming().trackLike(platform, trackId, like),
        onError: showError,
        onSuccess: (_data, { platform }) => {
            void queryClient.invalidateQueries({
                queryKey: ['streaming', 'playlistTracks', platform],
            });
            void queryClient.invalidateQueries({ queryKey: onlinePlaylistsQueryKey(platform) });
        },
    });

    return {
        addTracks,
        createPlaylist,
        deletePlaylist,
        likeTrack,
        removeTracks,
        renamePlaylist,
    };
}
