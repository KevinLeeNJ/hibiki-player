import type { TFunction } from 'i18next';

import { LyricSource } from '/@/shared/types/domain-types';

const LYRIC_SOURCE_LABEL_KEYS: Record<LyricSource, string> = {
    [LyricSource.BILIBILI]: 'setting.lyricProvider.bilibili',
    [LyricSource.GENIUS]: 'setting.lyricProvider.genius',
    [LyricSource.KUGOU]: 'setting.lyricProvider.kugou',
    [LyricSource.LRCLIB]: 'setting.lyricProvider.lrclib',
    [LyricSource.NETEASE]: 'setting.lyricProvider.netease',
    [LyricSource.QQMUSIC]: 'setting.lyricProvider.qqMusic',
    [LyricSource.SIMPMUSIC]: 'setting.lyricProvider.simpmusic',
};

export const getLyricSourceLabel = (source: LyricSource, t: TFunction): string =>
    t(LYRIC_SOURCE_LABEL_KEYS[source], { defaultValue: source });

export const getLyricSourceOptions = (t: TFunction): Array<{ label: string; value: LyricSource }> =>
    Object.values(LyricSource).map((value) => ({
        label: getLyricSourceLabel(value, t),
        value,
    }));
