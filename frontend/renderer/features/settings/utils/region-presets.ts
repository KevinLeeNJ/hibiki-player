import type { StreamingPlatform } from '/@/shared/backend/streaming';

import { LyricSource } from '/@/shared/types/domain-types';

export const REGION_PRESETS = ['china', 'global'] as const;
export type RegionPreset = (typeof REGION_PRESETS)[number];

export const ALL_STREAMING_PLATFORMS: StreamingPlatform[] = ['wy', 'tx', 'kg', 'kw', 'mg', 'bili'];

const linksByRegion = {
    china: ['netease', 'qqMusic', 'kugou', 'kuwo', 'migu', 'bilibili'],
    global: ['lastFM', 'listenBrainz', 'musicBrainz', 'qobuz', 'spotify'],
} as const;

export const EXTERNAL_LINK_SERVICES = [...linksByRegion.china, ...linksByRegion.global] as const;
type ServiceFlags = Record<(typeof EXTERNAL_LINK_SERVICES)[number], boolean>;

export const externalLinkFlags = (selected: readonly string[]): ServiceFlags =>
    Object.fromEntries(
        EXTERNAL_LINK_SERVICES.map((key) => [key, selected.includes(key)]),
    ) as ServiceFlags;

export const getDefaultRegionPresetForLanguage = (language: string): RegionPreset =>
    language.toLowerCase().startsWith('zh') ? 'china' : 'global';

export interface RegionPresetPatch {
    general: ServiceFlags & { externalLinks: boolean };
    lyrics: {
        fetch: boolean;
        fetchTranslation: boolean;
        ignoreTitleTranslation: boolean;
        sources: LyricSource[];
    };
    onlineSearch: {
        enabled: boolean;
        mixIntoLibrary: boolean;
        platforms: StreamingPlatform[];
    };
    regionPreset: RegionPreset;
}

export const buildRegionPresetPatch = (preset: RegionPreset): RegionPresetPatch => {
    const china = preset === 'china';
    const regionPreset = china ? 'china' : 'global';
    return {
        general: { externalLinks: true, ...externalLinkFlags(linksByRegion[regionPreset]) },
        lyrics: {
            fetch: true,
            fetchTranslation: china,
            ignoreTitleTranslation: true,
            sources: china
                ? [LyricSource.NETEASE, LyricSource.QQMUSIC, LyricSource.KUGOU]
                : [LyricSource.LRCLIB, LyricSource.GENIUS, LyricSource.SIMPMUSIC],
        },
        onlineSearch: {
            enabled: china,
            mixIntoLibrary: china,
            platforms: china ? [...ALL_STREAMING_PLATFORMS] : [],
        },
        regionPreset,
    };
};
