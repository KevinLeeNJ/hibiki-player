import taxonomyJson from '/@/shared-data/genre/taxonomy.json';

export interface GenreTaxonomyData {
    genres: GenreTaxonomyEntry[];
    noiseTags: string[];
    sourceWeights: Record<string, number>;
    urlNoiseMarkers: string[];
    version: number;
}

export interface GenreTaxonomyEntry {
    aliases: string[];
    id: string;
    order: number;
    parent: null | string;
}

export const GENRE_TAXONOMY: GenreTaxonomyData = taxonomyJson as GenreTaxonomyData;

const entryById = new Map<string, GenreTaxonomyEntry>();
const aliasToId = new Map<string, string>();
const noiseTagSet = new Set(GENRE_TAXONOMY.noiseTags.map((t) => t.toLowerCase()));
const urlNoiseMarkers = GENRE_TAXONOMY.urlNoiseMarkers.map((m) => m.toLowerCase());

export function filterCanonicalGenres<T extends { id?: string; name: string }>(
    genres: null | T[] | undefined,
): T[] {
    if (!Array.isArray(genres) || genres.length === 0) {
        return [];
    }
    const out: T[] = [];
    const seen = new Set<string>();
    for (const item of genres) {
        if (!item) continue;
        const canonical = normalizeCanonicalGenre(item.name) ?? normalizeCanonicalGenre(item.id);
        if (!canonical || seen.has(canonical)) continue;
        seen.add(canonical);
        out.push({ ...item, name: canonical });
    }
    return out;
}

for (const entry of GENRE_TAXONOMY.genres) {
    entryById.set(entry.id, entry);
    const idKey = compactKey(entry.id);
    if (idKey) {
        aliasToId.set(idKey, entry.id);
    }
    for (const alias of entry.aliases) {
        const key = compactKey(alias);
        if (key && !aliasToId.has(key)) {
            aliasToId.set(key, entry.id);
        }
    }
}

export function getGenreEntry(id: string): GenreTaxonomyEntry | undefined {
    return entryById.get(id);
}

export function getParentGenres(): GenreTaxonomyEntry[] {
    return GENRE_TAXONOMY.genres.filter((g) => g.parent === null).sort((a, b) => a.order - b.order);
}

export function getSubGenres(parentId?: string): GenreTaxonomyEntry[] {
    return GENRE_TAXONOMY.genres
        .filter((g) => (parentId ? g.parent === parentId : g.parent !== null))
        .sort((a, b) => a.order - b.order);
}

export function isCanonicalGenreId(id: string): boolean {
    return entryById.has(id);
}

export function isGenreNoiseTag(raw: string): boolean {
    const lower = raw.trim().toLowerCase();
    if (!lower || noiseTagSet.has(lower)) {
        return true;
    }
    if (lower.includes('://') || urlNoiseMarkers.some((m) => lower.includes(m))) {
        return true;
    }
    if (/^\d{2,4}s$/i.test(lower) || /^\d+$/.test(lower)) {
        return true;
    }
    return false;
}

export function normalizeCanonicalGenre(raw?: null | string): null | string {
    if (!raw) return null;
    const trimmed = raw.trim();
    if (!trimmed || isGenreNoiseTag(trimmed)) {
        return null;
    }
    const key = compactKey(trimmed);
    if (!key) return null;
    return aliasToId.get(key) ?? null;
}

function compactKey(raw: string): string {
    return raw
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, '');
}
