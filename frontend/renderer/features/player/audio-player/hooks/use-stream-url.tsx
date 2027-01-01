import i18next from 'i18next';

import { api } from '/@/renderer/api';
import {
    isOnlineSong,
    parseBiliSongId,
} from '/@/renderer/features/search/utils/streaming-track-to-song';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { TranscodingConfig } from '/@/renderer/store';
import { toast } from '/@/shared/components/toast/toast';
import { QueueSong } from '/@/shared/types/domain-types';

export async function getPlaybackSource(song: QueueSong, transcode: Partial<TranscodingConfig>) {
    if (isOnlineSong(song)) return resolveOnlineSongUrl(song);
    return getSongUrl(song, transcode, true);
}

export async function resolveOnlineSongUrl(song: QueueSong) {
    const streaming = getDesktopBridge()?.hostBridge?.streaming;
    if (!streaming) {
        throw new Error('Online streaming requires desktop runtime');
    }
    const bili = parseBiliSongId(song.id);
    const req = bili
        ? { bvid: bili.bvid, cid: bili.cid, id: bili.bvid, platform: 'bili' as const }
        : song._onlineSource
          ? { id: song._onlineSource.id, platform: song._onlineSource.platform }
          : null;
    if (!req) {
        throw new Error(`Unsupported online track id: ${song.id}`);
    }
    const { isTrial, url } = await streaming.resolveUrl(req);
    return { isTrial, url };
}

export function showTrialNotice() {
    toast.info({
        id: 'streaming-trial',
        message: i18next.t('setting.streamingAccounts.trialNotice', {
            defaultValue: 'Playing preview clip. Sign in to stream the full track.',
        }),
    });
}

export const getSongUrl = async (
    song: QueueSong,
    transcode: Partial<TranscodingConfig>,
    skipAutoTranscode?: boolean,
    forRenderer?: boolean,
    startTime?: number,
) => {
    if (isOnlineSong(song)) {
        return (await resolveOnlineSongUrl(song)).url;
    }
    const url = await api.controller.getStreamUrl({
        apiClientProps: { serverId: song._serverId },
        query: {
            bitrate: transcode.bitrate,
            container: song.container,
            format: transcode.format,
            forRenderer,
            id: song.id,
            maxSampleRate: transcode.maxSampleRate,
            sampleRate: song.sampleRate,
            skipAutoTranscode,
            startTime,
            transcode: transcode.enabled ?? false,
        },
    });

    return url;
};
