import { describe, expect, it } from 'vitest';

import {
    ALL_STREAMING_PLATFORMS,
    buildRegionPresetPatch,
    getDefaultRegionPresetForLanguage,
} from '/@/renderer/features/settings/utils/region-presets';
import { LyricSource } from '/@/shared/types/domain-types';

describe('region presets', () => {
    it('infers china preset for zh locales and global otherwise', () => {
        expect(getDefaultRegionPresetForLanguage('zh-Hans')).toBe('china');
        expect(getDefaultRegionPresetForLanguage('zh-TW')).toBe('china');
        expect(getDefaultRegionPresetForLanguage('en')).toBe('global');
        expect(getDefaultRegionPresetForLanguage('ja')).toBe('global');
    });

    it('builds china preset without mutating language', () => {
        const patch = buildRegionPresetPatch('china');
        expect(patch.regionPreset).toBe('china');
        expect(patch.onlineSearch.enabled).toBe(true);
        expect(patch.onlineSearch.platforms).toEqual(ALL_STREAMING_PLATFORMS);
        expect(patch.lyrics.sources).toEqual([
            LyricSource.NETEASE,
            LyricSource.QQMUSIC,
            LyricSource.KUGOU,
        ]);
        expect(patch.lyrics.fetchTranslation).toBe(true);
        expect(patch.lyrics.ignoreTitleTranslation).toBe(true);
        expect(patch.general.bilibili).toBe(true);
        expect(patch.general.spotify).toBe(false);
        expect('language' in patch.general).toBe(false);
    });

    it('builds global preset disabling domestic online search while keeping smart fallback on', () => {
        const patch = buildRegionPresetPatch('global');
        expect(patch.regionPreset).toBe('global');
        expect(patch.onlineSearch.enabled).toBe(false);
        expect(patch.onlineSearch.platforms).toEqual([]);
        expect(patch.lyrics.sources).toEqual([
            LyricSource.LRCLIB,
            LyricSource.GENIUS,
            LyricSource.SIMPMUSIC,
        ]);
        expect(patch.lyrics.fetchTranslation).toBe(false);
        expect(patch.lyrics.ignoreTitleTranslation).toBe(true);
        expect(patch.general.bilibili).toBe(false);
        expect(patch.general.spotify).toBe(true);
        expect(patch.general.lastFM).toBe(true);
        expect('language' in patch.general).toBe(false);
    });
});
