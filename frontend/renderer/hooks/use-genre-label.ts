import type { TFunction } from 'i18next';

import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { isCanonicalGenreId, normalizeCanonicalGenre } from '/@/shared/utils/canonical-genre';

export function formatGenreLabel(raw: null | string | undefined, t: TFunction): string {
    const trimmed = raw?.trim();
    if (!trimmed) return '';
    const id = isCanonicalGenreId(trimmed)
        ? trimmed
        : (normalizeCanonicalGenre(trimmed) ?? trimmed);
    const key = `genre.${id}`;
    const translated = t(key, { defaultValue: '' });
    if (translated && translated !== key) {
        return translated;
    }
    return fallbackFormatId(id);
}

export function useGenreLabel(): (raw: null | string | undefined) => string {
    const { t } = useTranslation();
    return useCallback((raw: null | string | undefined) => formatGenreLabel(raw, t), [t]);
}

function fallbackFormatId(id: string): string {
    return id
        .split(/[\s_-]+/)
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ');
}
