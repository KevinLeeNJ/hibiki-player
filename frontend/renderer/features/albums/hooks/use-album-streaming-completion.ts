import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import {
    getMusicStreamingPlatforms,
    normalizeMatchKey,
} from '/@/renderer/features/artists/api/merge-streaming';
import { isSameTrack } from '/@/renderer/features/artists/utils/track-match';
import { streamingTrackToSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { useLastfmApiKey, useOnlineSearchSettings } from '/@/renderer/store';
import { StreamingPlatform, StreamingTrack } from '/@/shared/backend/streaming';
import { Album, Song } from '/@/shared/types/domain-types';
import { buildLocalCoverCacheUrl } from '/@/shared/utils/cover-cache-url';

const COMPLETION_STALE_TIME = 1000 * 60 * 10;

export function useAlbumStreamingCompletion(
    album: Album | undefined,
    platformIds: Record<string, string> | undefined,
    enabled: boolean,
): Song[] {
    const onlineSearch = useOnlineSearchSettings();
    const lastfmApiKey = useLastfmApiKey();
    const bridge = getDesktopBridge();
    const streaming = bridge?.hostBridge?.streaming;
    const platforms = useMemo(
        () =>
            getMusicStreamingPlatforms(
                onlineSearch.platforms,
                onlineSearch.enabled && onlineSearch.mixIntoLibrary !== false,
            ),
        [onlineSearch.enabled, onlineSearch.mixIntoLibrary, onlineSearch.platforms],
    );
    const localSongs = useMemo(() => album?.songs ?? [], [album?.songs]);
    const albumName = album?.name?.trim() ?? '';
    const artistName =
        album?.albumArtists?.[0]?.name?.trim() || album?.albumArtistName?.trim() || '';
    const target = useMemo(
        () => pickBestPlatformId(platformIds, platforms),
        [platformIds, platforms],
    );

    const canFetch =
        enabled &&
        Boolean(
            streaming &&
            albumName &&
            !isBareNumeric(albumName) &&
            platforms.length > 0 &&
            (target || artistName),
        );

    const { data: streamingTracks } = useQuery<StreamingTrack[]>({
        enabled: canFetch,
        gcTime: COMPLETION_STALE_TIME,
        queryFn: async () => {
            if (!streaming) return [];
            const resolvedTarget = target;
            if (resolvedTarget) {
                const detail = await streaming.albumDetail({
                    albumId: resolvedTarget.albumId,
                    artist: artistName || undefined,
                    lastfmApiKey: lastfmApiKey || undefined,
                    name: albumName,
                    platform: resolvedTarget.platform,
                    platforms,
                });
                if (detail.songs.length > 0) {
                    return detail.songs;
                }
            }
            const res = await streaming.search({
                limit: 30,
                musicOnly: true,
                platform: 'all',
                platforms,
                query: [artistName, albumName].filter(Boolean).join(' '),
            });
            const albumKey = normalizeMatchKey(albumName);
            const artistKey = normalizeMatchKey(artistName);
            return res.items.filter((track) => {
                const trackAlbumKey = normalizeMatchKey(track.album);
                if (!trackAlbumKey || trackAlbumKey !== albumKey) return false;
                if (!artistKey) return true;
                return track.artists.some((a) => {
                    const key = normalizeMatchKey(a);
                    return (
                        Boolean(key) &&
                        (key === artistKey || key.includes(artistKey) || artistKey.includes(key))
                    );
                });
            });
        },
        queryKey: [
            'streaming',
            'albumCompletion',
            album?.id ?? '',
            albumName,
            artistName,
            target?.platform ?? '',
            target?.albumId ?? '',
            platforms.join(','),
        ],
        retry: false,
        staleTime: COMPLETION_STALE_TIME,
    });

    return useMemo(() => {
        if (!streamingTracks || streamingTracks.length === 0) {
            return localSongs;
        }
        const localHasBogusTrackNumbers =
            localSongs.length > 1 &&
            localSongs.every((song) => !song.trackNumber || song.trackNumber <= 1);
        const usedStreamingIndices = new Set<number>();

        // Keep every local song as primary, and backfill missing track/disc/year metadata
        // from its matched online track when found.
        const mergedLocal = localSongs.map((song) => {
            const matchIdx = streamingTracks.findIndex(
                (track, idx) =>
                    !usedStreamingIndices.has(idx) &&
                    isSameTrack(
                        {
                            discNumber: song.discNumber,
                            durationMs: song.duration,
                            title: song.name,
                            trackNumber: song.trackNumber,
                        },
                        {
                            discNumber: 1,
                            durationMs: track.durationMs,
                            title: track.title,
                            trackNumber: track.trackNumber,
                        },
                        {
                            ignoreDuplicateTrackNumbers: localHasBogusTrackNumbers,
                            sameAlbum: true,
                        },
                    ),
            );
            if (matchIdx === -1) {
                return song;
            }
            usedStreamingIndices.add(matchIdx);
            const matched = streamingTracks[matchIdx];
            const needsTrackNumber =
                !song.trackNumber ||
                song.trackNumber <= 0 ||
                (localHasBogusTrackNumbers &&
                    Boolean(matched.trackNumber && matched.trackNumber > 0));
            const needsYear = (!song.releaseYear || song.releaseYear <= 0) && Boolean(matched.year);
            if (!needsTrackNumber && !needsYear) {
                return song;
            }
            return {
                ...song,
                ...(needsTrackNumber && matched.trackNumber && matched.trackNumber > 0
                    ? { trackNumber: matched.trackNumber }
                    : {}),
                ...(needsYear && matched.year ? { releaseYear: matched.year } : {}),
            };
        });

        const missing: Song[] = [];
        for (let idx = 0; idx < streamingTracks.length; idx += 1) {
            if (usedStreamingIndices.has(idx)) continue;
            const track = streamingTracks[idx];
            if (!track.title?.trim()) continue;
            const converted = streamingTrackToSong(track);
            const imageUrl = track.coverUrl
                ? buildLocalCoverCacheUrl(
                      track.coverUrl,
                      `stream:${track.platform}:${track.id}`,
                      bridge?.runtimeInfo,
                      'normal',
                  )
                : (album?.imageUrl ?? converted.imageUrl);
            missing.push({
                ...converted,
                album: converted.album || albumName,
                imageUrl,
            });
        }

        if (missing.length === 0 && mergedLocal.every((s, i) => s === localSongs[i])) {
            return localSongs;
        }

        return [...mergedLocal, ...missing].sort((a, b) => {
            const discDiff = (a.discNumber || 1) - (b.discNumber || 1);
            if (discDiff !== 0) return discDiff;
            const trackA = a.trackNumber && a.trackNumber > 0 ? a.trackNumber : 9999;
            const trackB = b.trackNumber && b.trackNumber > 0 ? b.trackNumber : 9999;
            if (trackA !== trackB) return trackA - trackB;
            return a.name.localeCompare(b.name);
        });
    }, [album?.imageUrl, albumName, bridge?.runtimeInfo, localSongs, streamingTracks]);
}

function isBareNumeric(raw?: null | string): boolean {
    return /^\d{4,}$/.test((raw ?? '').trim());
}

function pickBestPlatformId(
    platformIds: Record<string, string> | undefined,
    enabledPlatforms: StreamingPlatform[],
): null | { albumId: string; platform: StreamingPlatform } {
    if (!platformIds) return null;
    for (const platform of enabledPlatforms) {
        const id = platformIds[platform]?.trim();
        if (id) {
            return { albumId: id, platform };
        }
    }
    for (const fallback of ['wy', 'tx', 'kg', 'kw', 'mg'] as StreamingPlatform[]) {
        const id = platformIds[fallback]?.trim();
        if (id) {
            return { albumId: id, platform: fallback };
        }
    }
    return null;
}
