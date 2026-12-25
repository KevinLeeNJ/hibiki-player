import type { Song } from '/@/shared/types/domain-types';

import { describe, expect, it } from 'vitest';

import {
    RECOMMEND_PROFILES,
    rerankRemoteCandidates,
} from '/@/renderer/features/recommendation/remote-rerank';
import { LibraryItem, ServerType } from '/@/shared/types/domain-types';

function makeSong(overrides: Partial<Song> & { id: string }): Song {
    return {
        _itemType: LibraryItem.SONG,
        _serverId: 'remote-1',
        _serverType: ServerType.SUBSONIC,
        album: `Album ${overrides.albumId ?? overrides.id}`,
        albumArtistName: overrides.artistName ?? `Artist ${overrides.id}`,
        albumArtists: [],
        albumId: overrides.albumId ?? `al-${overrides.id}`,
        artistName: overrides.artistName ?? `Artist ${overrides.id}`,
        artists: [],
        bitDepth: null,
        bitRate: 320,
        blurHash: null,
        bpm: 120,
        channels: 2,
        codec: 'mp3',
        comment: null,
        compilation: false,
        container: 'mp3',
        createdAt: '2026-01-01T00:00:00Z',
        date: null,
        discNumber: 1,
        discSubtitle: null,
        duration: 200_000,
        explicitStatus: null,
        folderId: null,
        gain: null,
        genres: [],
        imageId: null,
        imageUrl: null,
        lastPlayedAt: null,
        libraryId: null,
        libraryName: null,
        lyrics: null,
        mbzAlbumId: null,
        mbzAlbumType: null,
        mbzRecordingId: null,
        mbzReleaseGroupId: null,
        mbzTrackId: null,
        missing: false,
        name: `Track ${overrides.id}`,
        originalDate: null,
        originalYear: null,
        participants: null,
        path: `/music/${overrides.id}.mp3`,
        peak: null,
        playCount: 0,
        releaseDate: null,
        releaseYear: 2022,
        sampleRate: 44100,
        size: 1024,
        sortName: `Track ${overrides.id}`,
        tags: null,
        thumbHash: null,
        trackNumber: 1,
        trackSubtitle: null,
        updatedAt: '2026-01-01T00:00:00Z',
        userFavorite: false,
        userRating: null,
        year: 2022,
        ...overrides,
    };
}

describe('remote-rerank', () => {
    it('dedupes seed, excluded IDs, missing items, and title+artist duplicates keeping richest metadata', () => {
        const seed = makeSong({ artistName: 'Seed Artist', id: 'seed', name: 'Origin' });
        const sparseDup = makeSong({
            artistName: 'Alpha',
            id: 'dup-1',
            name: 'Echo',
            tags: null,
        });
        const richDup = makeSong({
            artistName: 'Alpha',
            id: 'dup-2',
            name: 'Echo',
            playCount: 10,
            tags: { mood: ['calm'] },
            userFavorite: true,
        });
        const excluded = makeSong({ id: 'skip-me' });
        const missing = makeSong({ id: 'gone', missing: true });
        const sameAsSeed = makeSong({
            artistName: 'Seed Artist',
            id: 'seed-clone',
            name: 'Origin',
        });

        const result = rerankRemoteCandidates(
            seed,
            [seed, sameAsSeed, excluded, missing, sparseDup, richDup],
            {
                excludeTrackIds: ['skip-me'],
                limit: 10,
                profile: 'related',
            },
        );
        expect(result.map((s) => s.id)).toEqual(['dup-2']);
    });

    it('enforces artistCooldown between consecutive selections', () => {
        const seed = makeSong({ artistName: 'Seed', id: 'seed' });
        const a1 = makeSong({ albumId: 'al1', artistName: 'Artist A', id: 'a1' });
        const a2 = makeSong({ albumId: 'al2', artistName: 'Artist A', id: 'a2' });
        const b1 = makeSong({ albumId: 'al3', artistName: 'Artist B', id: 'b1' });
        const c1 = makeSong({ albumId: 'al4', artistName: 'Artist C', id: 'c1' });
        const baseScores = new Map([
            ['a1', 1.0],
            ['a2', 0.99],
            ['b1', 0.5],
            ['c1', 0.4],
        ]);

        const result = rerankRemoteCandidates(seed, [a1, a2, b1, c1], {
            artistCooldown: 2,
            baseScores,
            limit: 4,
            mmrLambda: 1.0,
        });
        expect(result.map((s) => s.id)).toEqual(['a1', 'b1', 'c1', 'a2']);
    });

    it('caps tracks per album via maxPerAlbum', () => {
        const seed = makeSong({ id: 'seed' });
        const t1 = makeSong({ albumId: 'same-al', artistName: 'Art 1', id: 't1' });
        const t2 = makeSong({ albumId: 'same-al', artistName: 'Art 2', id: 't2' });
        const t3 = makeSong({ albumId: 'same-al', artistName: 'Art 3', id: 't3' });
        const other = makeSong({ albumId: 'other-al', artistName: 'Art 4', id: 'other' });

        const singlePerAlbum = rerankRemoteCandidates(seed, [t1, t2, t3, other], {
            artistCooldown: 0,
            limit: 5,
            maxPerAlbum: 1,
        });
        expect(singlePerAlbum.map((s) => s.id)).toHaveLength(2);
        expect(singlePerAlbum.filter((s) => s.albumId === 'same-al')).toHaveLength(1);

        const twoPerAlbum = rerankRemoteCandidates(seed, [t1, t2, t3, other], {
            artistCooldown: 0,
            limit: 5,
            maxPerAlbum: 2,
        });
        expect(twoPerAlbum.filter((s) => s.albumId === 'same-al')).toHaveLength(2);
    });

    it('applies MMR diversity penalty to prefer distinct metadata when mmrLambda is low', () => {
        const genre = (name: string) => ({
            _itemType: LibraryItem.GENRE as const,
            _serverId: 'remote-1',
            _serverType: ServerType.SUBSONIC,
            albumCount: null,
            id: name,
            imageId: null,
            imageUrl: null,
            name,
            songCount: null,
        });
        const seed = makeSong({ genres: [genre('Pop'), genre('Rock')], id: 'seed' });
        const top = makeSong({
            albumId: 'al1',
            artistName: 'Art 1',
            genres: [genre('Pop'), genre('Rock')],
            id: 'top',
        });
        const cloneStyle = makeSong({
            albumId: 'al2',
            artistName: 'Art 2',
            genres: [genre('Pop'), genre('Rock')],
            id: 'clone',
        });
        const diverse = makeSong({
            albumId: 'al3',
            artistName: 'Art 3',
            genres: [genre('Pop'), genre('Jazz')],
            id: 'diverse',
        });
        const baseScores = new Map([
            ['clone', 0.85],
            ['diverse', 0.82],
            ['top', 0.95],
        ]);

        const strictRel = rerankRemoteCandidates(seed, [top, cloneStyle, diverse], {
            artistCooldown: 0,
            baseScores,
            limit: 3,
            maxPerAlbum: 1,
            mmrLambda: 1.0,
        });
        expect(strictRel.map((s) => s.id)).toEqual(['top', 'clone', 'diverse']);

        const diverseResult = rerankRemoteCandidates(seed, [top, cloneStyle, diverse], {
            artistCooldown: 0,
            baseScores,
            limit: 3,
            maxPerAlbum: 1,
            mmrLambda: 0.3,
        });
        expect(diverseResult.map((s) => s.id)).toEqual(['top', 'diverse', 'clone']);
    });

    it('exposes the three design-doc profile presets', () => {
        expect(RECOMMEND_PROFILES.auto_dj.artistCooldown).toBe(3);
        expect(RECOMMEND_PROFILES.auto_dj.maxPerAlbum).toBe(1);
        expect(RECOMMEND_PROFILES.related.mmrLambda).toBe(0.8);
        expect(RECOMMEND_PROFILES.home_hero.rediscoveryWeight).toBe(0.2);
    });
});
