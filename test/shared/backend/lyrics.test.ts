import { describe, expect, it } from 'vitest';

import { lyricsCommandSchema } from '/@/shared/backend/lyrics';
import { getLyricsSongMetadata } from '/@/shared/lyrics/song-identity';
import { LyricSource, Song } from '/@/shared/types/domain-types';

const scope = { accountId: '', mediaVersion: ':0:0', serverId: 'server', songId: 'song' };
const options = {
    fetchRomanization: false,
    fetchTranslation: true,
    ignoreTitleTranslation: true,
    sources: Object.values(LyricSource),
};
const song = getLyricsSongMetadata({ name: 'Song' } as Song);

describe('lyrics command contract', () => {
    it('accepts a request built from sparse song metadata', () => {
        const command = { method: 'getRemoteLyricsBySong', options, scope, song };
        expect(lyricsCommandSchema.parse(command)).toEqual(command);
    });

    it('rejects unknown methods, library data and unbounded identifiers', () => {
        const base = { method: 'getRemoteLyricsBySong', options, scope, song };
        for (const invalid of [
            { method: 'openExternal', url: 'https://example.test' },
            { ...base, song: { ...song, path: '/music/song.flac' } },
            { ...base, scope: { ...scope, credential: 'secret' } },
            { ...base, scope: { ...scope, songId: 'x'.repeat(513) } },
            { ...base, options: { ...options, sources: ['unknown'] } },
        ]) {
            expect(lyricsCommandSchema.safeParse(invalid).success).toBe(false);
        }
    });

    it('keeps only display metadata of a manual selection', () => {
        const command = lyricsCommandSchema.parse({
            binding: {
                offsetMs: 5,
                selection: {
                    artist: 'A',
                    id: '1',
                    lyrics: 'full text',
                    name: 'N',
                    remote: true,
                    source: LyricSource.KUGOU,
                },
            },
            method: 'setLyricsBinding',
            scope,
        });
        expect(command).not.toHaveProperty('binding.selection.lyrics');
        expect(command).toHaveProperty('binding.selection.id', '1');
    });
});
