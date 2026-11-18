import { hasLyricsContent } from '/@/renderer/features/lyrics/api/lyrics-utils';
import { getServerById, useSettingsStore } from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import {
    InternetProviderLyricSearchResponse,
    LyricsFetchOptions,
    LyricSource,
    LyricsScope,
    ProviderLyricsResult,
    QueueSong,
    RemoteLyricsAutoResult,
    Song,
} from '/@/shared/types/domain-types';

// Resolve on demand because the dev module graph can evaluate before preload is exposed.
export const getLyricsIpc = () => (typeof window !== 'undefined' ? window.api?.lyrics : undefined);

const readFetchOptions = (): LyricsFetchOptions => {
    const { enableRomaji, fetchTranslation, ignoreTitleTranslation, sources } =
        useSettingsStore.getState().lyrics;
    return {
        fetchRomanization: !!enableRomaji,
        fetchTranslation,
        ignoreTitleTranslation,
        sources,
    };
};

const buildScope = (serverId: string, song: QueueSong): LyricsScope => ({
    accountId: getServerById(serverId)?.username ?? '',
    serverId,
    songId: String(song.id),
});

const usableResult = (result: null | ProviderLyricsResult): null | ProviderLyricsResult =>
    result && hasLyricsContent(result.lyrics.lyrics) ? result : null;

export async function fetchRemoteLyricsAuto(
    song: QueueSong,
    serverId: string,
): Promise<RemoteLyricsAutoResult> {
    const lyricsIpc = getLyricsIpc();
    if (useSettingsStore.getState().lyrics.fetch && lyricsIpc) {
        try {
            const { fallbacks, result } = await lyricsIpc.getRemoteLyricsBySong(
                song,
                readFetchOptions(),
                buildScope(serverId, song),
            );
            return { fallbacks, result: usableResult(result) };
        } catch (error) {
            logger.warn('Automatic lyrics request failed', { error });
        }
    }
    return { fallbacks: [], result: null };
}

export async function fetchRemoteLyricsById({
    remoteSongId,
    remoteSource,
    song,
}: {
    remoteSongId: string;
    remoteSource: LyricSource;
    song?: QueueSong | Song;
}): Promise<null | ProviderLyricsResult> {
    const lyricsIpc = getLyricsIpc();
    if (!lyricsIpc) return null;
    try {
        return usableResult(
            await lyricsIpc.getRemoteLyricsByRemoteId(
                { remoteSongId, remoteSource, song },
                readFetchOptions(),
            ),
        );
    } catch (error) {
        logger.warn('Selected lyrics request failed', { error, source: remoteSource });
        return null;
    }
}

export async function fetchWordLevelCascade(
    fallbacks: InternetProviderLyricSearchResponse[],
    song: QueueSong,
    serverId: string,
): Promise<null | ProviderLyricsResult> {
    const lyricsIpc = getLyricsIpc();
    if (!lyricsIpc) return null;
    try {
        return usableResult(
            await lyricsIpc.cascadeWordLevelLyrics(
                fallbacks,
                readFetchOptions(),
                buildScope(serverId, song),
                song,
            ),
        );
    } catch (error) {
        logger.warn('Word-level lyrics request failed', { error });
        return null;
    }
}
