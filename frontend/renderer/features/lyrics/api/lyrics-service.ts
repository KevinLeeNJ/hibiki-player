import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { getServerById } from '/@/renderer/store';
import { LyricsBridge } from '/@/shared/backend/lyrics';
import { getMediaVersion } from '/@/shared/lyrics/song-identity';
import { LyricsScope, QueueSong } from '/@/shared/types/domain-types';

/** The host's lyrics service, absent in the web build. */
// Resolve on demand because the dev module graph can evaluate before preload is exposed.
export const getLyricsService = (): LyricsBridge | undefined =>
    typeof window !== 'undefined' ? getDesktopBridge()?.hostBridge?.lyrics : undefined;

export const buildLyricsScope = (serverId: string, song: QueueSong): LyricsScope => ({
    accountId: getServerById(serverId)?.username ?? '',
    mediaVersion: getMediaVersion(song),
    serverId,
    songId: String(song.id),
});
