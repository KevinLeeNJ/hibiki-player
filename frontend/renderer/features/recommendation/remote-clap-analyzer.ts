import type {
    RecommendationAnalyzeRemoteResponse,
    RemoteTrackClipInput,
} from '/@/shared/backend/recommendation';

import { api } from '/@/renderer/api';
import { isOnlineSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { useAuthStore } from '/@/renderer/store/auth.store';
import { useSettingsStore } from '/@/renderer/store/settings.store';
import { getServerUrl } from '/@/renderer/utils/normalize-server-url';
import { APP_NAME } from '/@/shared/constants/app-identity';
import {
    type ServerListItem,
    type ServerListItemWithCredential,
    ServerType,
    type Song,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';

type CloudServerInput = ServerListItem | ServerListItemWithCredential;

const CLAP_BITRATE_KBPS = 64;
const CLIP_MIN_DURATION_SEC = 25;
const BATCH_PAGE_SIZE = 500;
const MAX_REMOTE_SONGS = 10_000;
const TICKS_PER_SECOND = 10_000_000;

const CLOUD_SERVER_TYPES = new Set<ServerType>([
    ServerType.JELLYFIN,
    ServerType.NAVIDROME,
    ServerType.SUBSONIC,
]);

const submittedRemoteTracks = new Set<string>();

export async function analyzeRemoteTrackOpportunistic(
    server: CloudServerInput,
    song: Song,
): Promise<void> {
    if (!isLocalRecommendationEnabled()) return;
    if (!server?.id || !song?.id || !isCloudRecommendationServer(server) || isOnlineSong(song)) {
        return;
    }

    const key = `${server.id}:${song.id}`;
    if (submittedRemoteTracks.has(key)) return;

    const input = buildRemoteTrackClipInput(server, song);
    if (!input) return;

    const bridge = getDesktopBridge()?.hostBridge?.recommendation;
    if (!bridge?.analyzeRemoteTracks) return;

    submittedRemoteTracks.add(key);
    try {
        await bridge.analyzeRemoteTracks({
            libraryId: server.id,
            mode: 'single',
            tracks: [input],
        });
    } catch {
        submittedRemoteTracks.delete(key);
    }
}

export function buildRemoteTrackClipInput(
    server: CloudServerInput,
    song: Song,
): null | RemoteTrackClipInput {
    if (!server?.id || !isCloudRecommendationServer(server) || !song?.id || isOnlineSong(song)) {
        return null;
    }

    const offsetsSec = computeClipOffsetsSec(song.duration);
    const urls =
        server.type === ServerType.JELLYFIN
            ? buildJellyfinUrls(server, song.id, offsetsSec)
            : buildSubsonicUrls(server, song.id, offsetsSec);
    if (!urls) return null;

    const genres = song.genres?.map((g) => g.name).filter(Boolean);
    const durationMs =
        typeof song.duration === 'number' && song.duration >= 0
            ? Math.round(song.duration)
            : undefined;

    return {
        ...(song.albumId ? { albumId: song.albumId } : {}),
        ...(song.album ? { albumName: song.album } : {}),
        ...(song.artists?.[0]?.id ? { artistId: song.artists[0].id } : {}),
        ...(song.artistName ? { artistName: song.artistName } : {}),
        clipUrls: urls.clipUrls,
        ...(durationMs !== undefined ? { durationMs } : {}),
        fallbackStreamUrl: urls.fallbackStreamUrl,
        fingerprint: `${song.id}:${song.duration ?? 0}:${song.size ?? 0}`,
        ...(genres && genres.length > 0 ? { genres } : {}),
        ...(song.name ? { title: song.name } : {}),
        trackId: song.id,
        ...(typeof song.releaseYear === 'number' ? { year: song.releaseYear } : {}),
    };
}

const CLOUD_SONGS_TTL_MS = 60_000;
const cloudSongsCache = new Map<string, { fetchedAt: number; songs: Song[] }>();
const cloudSongsInFlight = new Map<string, Promise<Song[]>>();

export function clearRemoteCloudSongsCache(serverId?: string): void {
    if (serverId) {
        cloudSongsCache.delete(serverId);
        return;
    }
    cloudSongsCache.clear();
}

export async function fetchCloudLibrarySongs(serverId: string): Promise<Song[]> {
    const cached = cloudSongsCache.get(serverId);
    if (cached && Date.now() - cached.fetchedAt < CLOUD_SONGS_TTL_MS) {
        return cached.songs;
    }
    const existing = cloudSongsInFlight.get(serverId);
    if (existing) {
        return existing;
    }

    const request = (async () => {
        const seenIds = new Set<string>();
        const songs: Song[] = [];
        let startIndex = 0;

        while (startIndex < MAX_REMOTE_SONGS) {
            const page = await api.controller.getSongList({
                apiClientProps: { serverId },
                query: {
                    limit: BATCH_PAGE_SIZE,
                    sortBy: SongListSort.NAME,
                    sortOrder: SortOrder.ASC,
                    startIndex,
                },
            });
            const items = page?.items ?? [];
            if (items.length === 0) break;
            for (const song of items) {
                if (!song.id || seenIds.has(song.id)) continue;
                seenIds.add(song.id);
                songs.push(song);
            }
            startIndex += items.length;
            if (items.length < BATCH_PAGE_SIZE) break;
            if (page.totalRecordCount !== null && startIndex >= page.totalRecordCount) break;
        }

        cloudSongsCache.set(serverId, { fetchedAt: Date.now(), songs });
        return songs;
    })();

    cloudSongsInFlight.set(serverId, request);
    try {
        return await request;
    } finally {
        cloudSongsInFlight.delete(serverId);
    }
}

export function isCloudRecommendationServer(
    server: null | Pick<ServerListItem, 'type'> | undefined,
): boolean {
    return Boolean(server && CLOUD_SERVER_TYPES.has(server.type));
}

export function resetSubmittedRemoteTracksForTest(): void {
    submittedRemoteTracks.clear();
    cloudSongsCache.clear();
    cloudSongsInFlight.clear();
}

export async function startRemoteLibraryAnalysis(
    server: CloudServerInput,
    options?: { clearFirst?: boolean },
): Promise<RecommendationAnalyzeRemoteResponse> {
    const bridge = getDesktopBridge()?.hostBridge?.recommendation;
    if (!server?.id || !isCloudRecommendationServer(server) || !bridge?.analyzeRemoteTracks) {
        return { ok: false, queued: 0 };
    }

    if (options?.clearFirst) {
        const prefix = `${server.id}:`;
        for (const key of submittedRemoteTracks) {
            if (key.startsWith(prefix)) submittedRemoteTracks.delete(key);
        }
    }

    const songs = await fetchCloudLibrarySongs(server.id);
    const tracks = songs
        .map((song) => buildRemoteTrackClipInput(server, song))
        .filter((input): input is RemoteTrackClipInput => Boolean(input));

    return bridge.analyzeRemoteTracks({
        clearFirst: options?.clearFirst,
        libraryId: server.id,
        mode: 'batch',
        tracks,
    });
}

function buildJellyfinUrls(
    server: CloudServerInput,
    songId: string,
    offsetsSec: number[],
): null | { clipUrls: string[]; fallbackStreamUrl: string } {
    const serverUrl = getServerUrl(server);
    const credential = getServerCredential(server);
    if (!serverUrl || !credential) return null;
    const deviceId = getDeviceId();
    const encodedId = encodeURIComponent(songId);
    const clipUrls = offsetsSec.map((offsetSec) => {
        const startTimeTicks = offsetSec > 0 ? Math.round(offsetSec * TICKS_PER_SECOND) : 0;
        const playSessionId = `hibiki-clap-${songId}-mp3-${startTimeTicks}`;
        let url =
            `${serverUrl}/audio/${encodedId}/universal` +
            `?userId=${server.userId}` +
            `&deviceId=${deviceId}` +
            '&audioCodec=mp3' +
            `&apiKey=${credential}` +
            `&playSessionId=${playSessionId}` +
            '&container=mp3' +
            '&transcodingProtocol=http&transcodingContainer=mp3' +
            `&maxStreamingBitrate=${CLAP_BITRATE_KBPS * 1000}`;
        if (startTimeTicks > 0) {
            url += `&startTimeTicks=${startTimeTicks}`;
        }
        return url;
    });
    return {
        clipUrls,
        fallbackStreamUrl: `${serverUrl}/Items/${encodedId}/Download?apiKey=${credential}&playSessionId=${deviceId}`,
    };
}

function buildSubsonicUrls(
    server: CloudServerInput,
    songId: string,
    offsetsSec: number[],
): null | { clipUrls: string[]; fallbackStreamUrl: string } {
    const serverUrl = getServerUrl(server);
    const credential = getServerCredential(server);
    if (!serverUrl || !credential) return null;
    const base = `${serverUrl}/rest/stream.view?id=${encodeURIComponent(songId)}&v=1.13.0&c=${APP_NAME}&${credential}`;
    const clipUrls = offsetsSec.map((offsetSec) => {
        const offsetParam = offsetSec > 0 ? `&timeOffset=${offsetSec}` : '';
        return `${base}&format=mp3&maxBitRate=${CLAP_BITRATE_KBPS}${offsetParam}`;
    });
    return {
        clipUrls,
        fallbackStreamUrl: `${base}&format=raw`,
    };
}

function computeClipOffsetsSec(durationMs?: null | number): number[] {
    const durationSec = Math.max(0, Math.round((durationMs ?? 0) / 1000));
    if (durationSec >= CLIP_MIN_DURATION_SEC) {
        return [Math.round(durationSec * 0.3), Math.round(durationSec * 0.65)];
    }
    return [0];
}

function getDeviceId(): string {
    try {
        return typeof useAuthStore?.getState === 'function'
            ? useAuthStore.getState()?.deviceId || ''
            : '';
    } catch {
        return '';
    }
}

function getServerCredential(server: CloudServerInput): string {
    const direct = 'credential' in server ? server.credential : undefined;
    if (direct) return direct;
    try {
        return useAuthStore.getState?.()?.serverList?.[server.id]?.credential ?? '';
    } catch {
        return '';
    }
}

function isLocalRecommendationEnabled(): boolean {
    try {
        return Boolean(
            typeof useSettingsStore?.getState === 'function' &&
            useSettingsStore.getState()?.localRecommendation?.enabled,
        );
    } catch {
        return false;
    }
}
