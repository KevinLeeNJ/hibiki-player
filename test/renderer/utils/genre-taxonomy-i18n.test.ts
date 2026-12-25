import { beforeEach, describe, expect, it } from 'vitest';

import enLocale from '/@/i18n/locales/en.json';
import zhHansLocale from '/@/i18n/locales/zh-Hans.json';
import {
    clearClassificationsForTest,
    getTrackClassification,
    removeClassificationsOptimistic,
    setManualClassificationsOptimistic,
} from '/@/renderer/features/recommendation/classification-store';
import { formatGenreLabel } from '/@/renderer/hooks/use-genre-label';
import taxonomyJson from '/@/shared-data/genre/taxonomy.json';
import {
    filterCanonicalGenres,
    getParentGenres,
    getSubGenres,
    isCanonicalGenreId,
    isGenreNoiseTag,
    normalizeCanonicalGenre,
} from '/@/shared/utils/canonical-genre';

describe('Genre taxonomy & i18n single source of truth', () => {
    it('covers 100% of canonical taxonomy IDs in both en.json and zh-Hans.json', () => {
        const enGenres = enLocale.genre as Record<string, string>;
        const zhGenres = zhHansLocale.genre as Record<string, string>;

        expect(enGenres).toBeDefined();
        expect(zhGenres).toBeDefined();

        const missingEn: string[] = [];
        const missingZh: string[] = [];

        for (const entry of taxonomyJson.genres) {
            if (!enGenres[entry.id]?.trim()) {
                missingEn.push(entry.id);
            }
            if (!zhGenres[entry.id]?.trim()) {
                missingZh.push(entry.id);
            }
        }

        expect(missingEn).toEqual([]);
        expect(missingZh).toEqual([]);
    });

    it('has zero alias collisions across canonical genres in taxonomy.json', () => {
        const seen = new Map<string, string>();
        const collisions: string[] = [];
        for (const entry of taxonomyJson.genres) {
            for (const raw of [entry.id, ...(entry.aliases ?? [])]) {
                const key = raw
                    .trim()
                    .toLowerCase()
                    .replace(/[^\p{L}\p{N}]+/gu, '');
                if (!key) continue;
                const prev = seen.get(key);
                if (prev && prev !== entry.id) {
                    collisions.push(`${key}: ${prev} vs ${entry.id}`);
                }
                seen.set(key, entry.id);
            }
        }
        expect(collisions).toEqual([]);
        expect(taxonomyJson.genres.length).toBeLessThanOrEqual(60);
    });

    it('uses natural Chinese music conventions while preserving proper nouns', () => {
        const zh = zhHansLocale.genre as Record<string, string>;
        expect(zh.pop).toBe('流行');
        expect(zh.rock).toBe('摇滚');
        expect(zh.electronic).toBe('电子');
        expect(zh.mandopop).toBe('华语流行');
        expect(zh.cantopop).toBe('粤语流行');
        expect(zh.guofeng).toBe('国风');
        expect(zh.post_rock).toBe('后摇');
        expect(zh.synth_pop).toBe('合成器流行');
        expect(zh.instrumental).toBe('纯音乐');
        expect(zh.anime).toBe('动漫');
        expect(zh.game_ost).toBe('游戏原声');
        expect(zh.j_pop).toBe('J-Pop');
        expect(zh.k_pop).toBe('K-Pop');
        expect(zh.rnb).toBe('R&B');
        expect(zh.vocaloid).toBe('Vocaloid');
        expect(zh.city_pop).toBe('City Pop');
        expect(zh.lo_fi).toBe('Lo-Fi');
    });

    it('provides JSON-backed canonical normalization and noise filtering', () => {
        expect(getParentGenres().length).toBe(18);
        expect(getSubGenres('pop').some((g) => g.id === 'j_pop')).toBe(true);
        expect(isCanonicalGenreId('mandopop')).toBe(true);
        expect(isCanonicalGenreId('not_a_real_genre')).toBe(false);

        expect(normalizeCanonicalGenre('J-Pop')).toBe('j_pop');
        expect(normalizeCanonicalGenre('华语流行')).toBe('mandopop');
        expect(normalizeCanonicalGenre('Post-Rock')).toBe('post_rock');
        expect(normalizeCanonicalGenre('seen live')).toBeNull();
        expect(normalizeCanonicalGenre('http://www.example.com/a.mp3')).toBeNull();
        expect(normalizeCanonicalGenre('2010s')).toBeNull();
        expect(isGenreNoiseTag('favorites')).toBe(true);

        const filtered = filterCanonicalGenres([
            { id: '', name: 'J-Pop' },
            { id: '', name: 'jpop' },
            { id: '', name: 'seen live' },
            { id: '', name: '摇滚' },
        ]);
        expect(filtered.map((g) => g.name)).toEqual(['j_pop', 'rock']);
    });

    it('formats canonical genre labels via i18n lookup function', () => {
        const zh = zhHansLocale.genre as Record<string, string>;
        const t = ((key: string, opts?: { defaultValue?: string }) => {
            if (key.startsWith('genre.')) {
                const id = key.slice(6);
                return zh[id] ?? opts?.defaultValue ?? key;
            }
            return opts?.defaultValue ?? key;
        }) as unknown as Parameters<typeof formatGenreLabel>[1];

        expect(formatGenreLabel('mandopop', t)).toBe('华语流行');
        expect(formatGenreLabel('J-Pop', t)).toBe('J-Pop');
        expect(formatGenreLabel('custom_unknown_style', t)).toBe('Custom Unknown Style');
        expect(formatGenreLabel('', t)).toBe('');
    });
});

describe('classification-store manual override state', () => {
    beforeEach(() => {
        clearClassificationsForTest();
    });

    it('stores locked manual overrides and clears them back to auto', () => {
        setManualClassificationsOptimistic('lib-1', ['t1', 't2'], 'j_pop');
        const t1 = getTrackClassification('lib-1', 't1');
        expect(t1).toEqual({
            isLocked: true,
            primaryGenre: 'j_pop',
            source: 'user',
        });

        removeClassificationsOptimistic('lib-1', ['t1']);
        expect(getTrackClassification('lib-1', 't1')).toBeUndefined();
        expect(getTrackClassification('lib-1', 't2')?.isLocked).toBe(true);
    });
});
