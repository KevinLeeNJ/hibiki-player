// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { mergeCloudAndClapGenres } from '/@/renderer/features/home/components/liquid-glass/liquid-glass-genres';
import { type Genre, LibraryItem, ServerType } from '/@/shared/types/domain-types';

const makeGenre = (overrides: Partial<Genre> = {}): Genre =>
    ({
        _itemType: LibraryItem.GENRE,
        _serverId: 'srv-1',
        _serverType: ServerType.NAVIDROME,
        albumCount: 2,
        id: 'rock',
        imageId: null,
        imageUrl: null,
        name: 'Rock',
        songCount: 10,
        ...overrides,
    }) as Genre;

describe('mergeCloudAndClapGenres', () => {
    it('safely ignores malformed genres with missing or empty names', () => {
        const malformedServer = [
            makeGenre({ id: 'bad-1', name: undefined as unknown as string }),
            makeGenre({ id: 'bad-2', name: '   ' }),
            makeGenre({ id: 'rock', name: 'Rock', songCount: 5 }),
        ];
        const malformedClap = [
            makeGenre({ id: 'bad-3', name: undefined as unknown as string, songCount: 99 }),
            makeGenre({ id: 'bad-4', name: '', songCount: 50 }),
            makeGenre({ id: 'rock', name: 'Rock', songCount: 20 }),
            makeGenre({ id: 'hip-hop', name: 'Hip-Hop', songCount: 12 }),
        ];

        const merged = mergeCloudAndClapGenres(malformedServer, malformedClap);
        expect(merged.map((g) => ({ id: g.id, name: g.name, songCount: g.songCount }))).toEqual([
            { id: 'rock', name: 'Rock', songCount: 20 },
            { id: 'hip-hop', name: 'Hip-Hop', songCount: 12 },
        ]);
    });
});
