import { getBackend } from '/@/main/features/core/backend';
import { localStore } from '/@/main/features/core/storage';
import { LyricsCommand } from '/@/shared/backend/lyrics';

/** Run one validated lyrics command by forwarding to the Rust `desktop-core` backend. */
export async function runLyricsCommand(command: LyricsCommand): Promise<unknown> {
    switch (command.method) {
        case 'cascadeWordLevelLyrics': {
            await localStore.ensureOpen();
            const backend = await getBackend();
            const res = await backend.request(
                'lyricsCascadeWordLevel',
                {
                    fallbacks: command.fallbacks,
                    options: command.options,
                    scope: command.scope,
                    song: command.song,
                },
                30_000,
            );
            return res.data;
        }
        case 'clearLyricsCache': {
            await localStore.ensureOpen();
            const backend = await getBackend();
            await backend.request('lyricsClearCache');
            return undefined;
        }
        case 'convertFurigana':
        case 'convertFuriganaFragment':
        case 'convertRomaji':
        case 'convertRomajiTokens':
        case 'parseLyricsTextTokens': {
            const backend = await getBackend();
            const res = await backend.request('japaneseLyrics', {
                op: command.method,
                text: command.text,
            });
            return res.result;
        }
        case 'getLyricsBinding':
            return localStore.getLyricsBinding(command.scope);
        case 'getRemoteLyricsByRemoteId': {
            const backend = await getBackend();
            const res = await backend.request(
                'lyricsGetByRemoteId',
                { options: command.options, query: command.query },
                30_000,
            );
            return res.data;
        }
        case 'getRemoteLyricsBySong': {
            await localStore.ensureOpen();
            const backend = await getBackend();
            const res = await backend.request(
                'lyricsGetBySong',
                { options: command.options, scope: command.scope, song: command.song },
                30_000,
            );
            return res.data;
        }
        case 'listLyricsBindings':
            return localStore.listLyricsBindings();
        case 'searchRemoteLyrics': {
            const backend = await getBackend();
            const res = await backend.request(
                'lyricsSearch',
                { params: command.params, sources: command.sources },
                30_000,
            );
            return res.data;
        }
        case 'setLyricsBinding':
            return localStore.setLyricsBinding(command.scope, command.binding);
    }
}
