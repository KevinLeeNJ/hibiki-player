import { api } from '/@/renderer/api';
import {
    isOnlineSong,
    parseBiliSongId,
} from '/@/renderer/features/search/utils/streaming-track-to-song';
import { sourceRequest } from '/@/renderer/features/search/utils/user-source-track';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { TranscodingConfig } from '/@/renderer/store';
import { QueueSong } from '/@/shared/types/domain-types';

async function resolveOnlineSongUrl(song: QueueSong): Promise<string> {
    const streaming = getDesktopBridge()?.hostBridge?.streaming;
    if (!streaming) {
        throw new Error('Online streaming requires desktop runtime');
    }
    if (song._onlineSource) {
        const result = await streaming.resolveUrl(sourceRequest(song, song._onlineSource));
        return result.url;
    }
    const parsed = parseBiliSongId(song.id);
    if (!parsed) {
        throw new Error(`Unsupported online track id: ${song.id}`);
    }
    const result = await streaming.biliPlayUrl(parsed.bvid, parsed.cid);
    return result.url;
}

export const getSongUrl = async (
    song: QueueSong,
    transcode: Partial<TranscodingConfig>,
    skipAutoTranscode?: boolean,
    forRenderer?: boolean,
    startTime?: number,
) => {
    if (isOnlineSong(song)) {
        return resolveOnlineSongUrl(song);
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
