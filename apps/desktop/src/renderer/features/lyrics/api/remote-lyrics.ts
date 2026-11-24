import { buildLyricsScope, getLyricsService } from '/@/renderer/features/lyrics/api/lyrics-service';
import { hasLyricsContent } from '/@/renderer/features/lyrics/api/lyrics-utils';
import { useSettingsStore } from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { getLyricsSongMetadata } from '/@/shared/lyrics/song-identity';
import {
    InternetProviderLyricSearchResponse,
    LyricsFetchOptions,
    LyricSource,
    ProviderLyricsResult,
    QueueSong,
    RemoteLyricsAutoResult,
} from '/@/shared/types/domain-types';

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

const usableResult = (result: null | ProviderLyricsResult): null | ProviderLyricsResult =>
    result && hasLyricsContent(result.lyrics.lyrics) ? result : null;

export async function fetchRemoteLyricsAuto(
    song: QueueSong,
    serverId: string,
): Promise<RemoteLyricsAutoResult> {
    const lyricsService = getLyricsService();
    if (useSettingsStore.getState().lyrics.fetch && lyricsService) {
        try {
            const { fallbacks, result } = await lyricsService.getRemoteLyricsBySong(
                getLyricsSongMetadata(song),
                readFetchOptions(),
                buildLyricsScope(serverId, song),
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
}: {
    remoteSongId: string;
    remoteSource: LyricSource;
}): Promise<null | ProviderLyricsResult> {
    const lyricsService = getLyricsService();
    if (!lyricsService) return null;
    try {
        return usableResult(
            await lyricsService.getRemoteLyricsByRemoteId(
                { remoteSongId, remoteSource },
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
    const lyricsService = getLyricsService();
    if (!lyricsService) return null;
    try {
        return usableResult(
            await lyricsService.cascadeWordLevelLyrics(
                fallbacks,
                readFetchOptions(),
                buildLyricsScope(serverId, song),
                getLyricsSongMetadata(song),
            ),
        );
    } catch (error) {
        logger.warn('Word-level lyrics request failed', { error });
        return null;
    }
}
