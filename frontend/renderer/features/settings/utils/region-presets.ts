import type { StreamingPlatform } from '/@/shared/backend/streaming';

import { LyricSource } from '/@/shared/types/domain-types';

export type RegionPreset = 'china' | 'global';

export const ALL_STREAMING_PLATFORMS: StreamingPlatform[] = ['wy', 'tx', 'kg', 'kw', 'mg', 'bili'];

export const getDefaultRegionPresetForLanguage = (language: string): RegionPreset =>
    language.toLowerCase().startsWith('zh') ? 'china' : 'global';

export interface RegionPresetPatch {
    general: {
        bilibili: boolean;
        externalLinks: boolean;
        kugou: boolean;
        kuwo: boolean;
        lastFM: boolean;
        listenBrainz: boolean;
        migu: boolean;
        musicBrainz: boolean;
        netease: boolean;
        qobuz: boolean;
        qqMusic: boolean;
        spotify: boolean;
    };
    lyrics: {
        fetch: boolean;
        fetchTranslation: boolean;
        ignoreTitleTranslation: boolean;
        sources: LyricSource[];
    };
    onlineSearch: {
        enabled: boolean;
        platforms: StreamingPlatform[];
    };
    regionPreset: RegionPreset;
}

export const buildRegionPresetPatch = (preset: RegionPreset): RegionPresetPatch => {
    if (preset === 'china') {
        return {
            general: {
                bilibili: true,
                externalLinks: true,
                kugou: true,
                kuwo: true,
                lastFM: false,
                listenBrainz: false,
                migu: true,
                musicBrainz: false,
                netease: true,
                qobuz: false,
                qqMusic: true,
                spotify: false,
            },
            lyrics: {
                fetch: true,
                fetchTranslation: true,
                ignoreTitleTranslation: true,
                sources: [LyricSource.NETEASE, LyricSource.QQMUSIC, LyricSource.KUGOU],
            },
            onlineSearch: {
                enabled: true,
                platforms: [...ALL_STREAMING_PLATFORMS],
            },
            regionPreset: 'china',
        };
    }

    return {
        general: {
            bilibili: false,
            externalLinks: true,
            kugou: false,
            kuwo: false,
            lastFM: true,
            listenBrainz: true,
            migu: false,
            musicBrainz: true,
            netease: false,
            qobuz: true,
            qqMusic: false,
            spotify: true,
        },
        lyrics: {
            fetch: true,
            fetchTranslation: false,
            ignoreTitleTranslation: true,
            sources: [LyricSource.LRCLIB, LyricSource.GENIUS, LyricSource.SIMPMUSIC],
        },
        onlineSearch: {
            enabled: false,
            platforms: [],
        },
        regionPreset: 'global',
    };
};
